import { env } from 'cloudflare:workers';
import {
  authRateLimitKey,
  authRateLimitStatus,
  clearAuthFailures,
  createUserSession,
  hashPassword,
  hasSameOrigin,
  isAdminEmail,
  PASSWORD_ITERATIONS,
  recordAuthAttempt,
  tooManyAttempts,
  verifyPassword,
} from '@/app/lib/wallet-auth';

type UserCredentials = {
  id: string;
  email: string;
  name: string;
  password_salt: string;
  password_hash: string;
  password_iterations: number;
  is_admin: number;
};

// Computed lazily: hashing at module load wasted CPU on every cold start.
let dummyPasswordRecord: ReturnType<typeof hashPassword> | null = null;
function getDummyPasswordRecord() {
  dummyPasswordRecord ??= hashPassword('constant-time-login-check');
  return dummyPasswordRecord;
}

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }

  let body: { email?: unknown; password?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const keys = [...new Set([
    await authRateLimitKey(request, 'wallet-login-ip'),
    await authRateLimitKey(request, 'wallet-login-identity', email.slice(0, 254)),
  ])];
  const now = Math.floor(Date.now() / 1000);
  for (const [index, key] of keys.entries()) {
    const retryAfter = await authRateLimitStatus(key, index === 0 ? 30 : 8, now);
    if (retryAfter) return tooManyAttempts(retryAfter);
  }
  if (!email || email.length > 254 || !password || password.length > 200) {
    await Promise.all(keys.map((key) => recordAuthAttempt(key, now)));
    return Response.json({ error: 'Adresse e-mail ou mot de passe incorrect.' }, { status: 401 });
  }

  const user = await env.DB.prepare(
    'SELECT id, email, name, password_salt, password_hash, password_iterations, is_admin FROM wallet_users WHERE email = ? LIMIT 1',
  ).bind(email).first<UserCredentials>();
  const credentials = user
    ? { salt: user.password_salt, hash: user.password_hash }
    : await getDummyPasswordRecord();
  const iterations = user?.password_iterations ?? PASSWORD_ITERATIONS;
  const valid = await verifyPassword(password, credentials.salt, credentials.hash, iterations);
  if (!user || !valid) {
    await Promise.all(keys.map((key) => recordAuthAttempt(key, now)));
    return Response.json({ error: 'Adresse e-mail ou mot de passe incorrect.' }, { status: 401 });
  }

  await Promise.all(keys.map(clearAuthFailures));
  if (iterations < PASSWORD_ITERATIONS) {
    const upgraded = await hashPassword(password);
    await env.DB.prepare(
      'UPDATE wallet_users SET password_salt = ?, password_hash = ?, password_iterations = ? WHERE id = ? AND password_hash = ?',
    ).bind(upgraded.salt, upgraded.hash, PASSWORD_ITERATIONS, user.id, user.password_hash).run();
  }

  // Self-heal: a whitelisted owner email gets its admin flag repaired here.
  const isAdmin = user.is_admin === 1 || isAdminEmail(user.email);
  if (isAdminEmail(user.email) && user.is_admin !== 1) {
    await env.DB.prepare('UPDATE wallet_users SET is_admin = 1 WHERE id = ?').bind(user.id).run();
  }

  const setCookie = await createUserSession(user.id, request);
  const response = Response.json({ user: { id: user.id, email: user.email, name: user.name, is_admin: isAdmin ? 1 : 0 } });
  response.headers.append('Set-Cookie', setCookie);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
