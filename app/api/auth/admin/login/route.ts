import { env } from 'cloudflare:workers';
import {
  createAdminSession,
  authRateLimitKey,
  authRateLimitStatus,
  clearAuthFailures,
  getAdminAccessToken,
  hasSameOrigin,
  isAdminEmail,
  PASSWORD_ITERATIONS,
  hashPassword,
  recordAuthAttempt,
  tooManyAttempts,
  verifyAdminAccessToken,
  verifyPassword,
} from '@/app/lib/wallet-auth';

// Computed lazily: hashing at module load wasted CPU on every cold start.
let dummyPasswordRecord: ReturnType<typeof hashPassword> | null = null;
function getDummyPasswordRecord() {
  dummyPasswordRecord ??= hashPassword('constant-time-admin-check');
  return dummyPasswordRecord;
}

type AdminCredentials = {
  id: string;
  email: string;
  password_salt: string;
  password_hash: string;
  password_iterations: number;
  is_admin: number;
};

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }

  let body: { token?: unknown; email?: unknown; password?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const rateKey = await authRateLimitKey(request, 'admin-login');
  const now = Math.floor(Date.now() / 1000);
  const retryAfter = await authRateLimitStatus(rateKey, 6, now);
  if (retryAfter) return tooManyAttempts(retryAfter);

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  // Path 1 — an administrator account: e-mail + password of a user whose
  // account is flagged as admin (is_admin = 1, e.g. tojolinos@gmail.com).
  if (email || password) {
    if (!email || email.length > 254 || !password || password.length > 200) {
      await recordAuthAttempt(rateKey, now);
      return Response.json({ error: 'Identifiants administrateur incorrects.' }, { status: 401 });
    }
    const user = await env.DB.prepare(
      'SELECT id, email, password_salt, password_hash, password_iterations, is_admin FROM wallet_users WHERE email = ? LIMIT 1',
    ).bind(email).first<AdminCredentials>();
    const credentials = user
      ? { salt: user.password_salt, hash: user.password_hash }
      : await getDummyPasswordRecord();
    const iterations = user?.password_iterations ?? PASSWORD_ITERATIONS;
    const valid = await verifyPassword(password, credentials.salt, credentials.hash, iterations);
    const isAdmin = !!user && (user.is_admin === 1 || isAdminEmail(user.email));
    if (!user || !valid || !isAdmin) {
      await recordAuthAttempt(rateKey, now);
      return Response.json({ error: 'Identifiants administrateur incorrects.' }, { status: 401 });
    }
    if (isAdminEmail(user.email) && user.is_admin !== 1) {
      await env.DB.prepare('UPDATE wallet_users SET is_admin = 1 WHERE id = ?').bind(user.id).run();
    }
    await clearAuthFailures(rateKey);
    const response = Response.json({ success: true });
    response.headers.append('Set-Cookie', await createAdminSession(request));
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }

  // Path 2 — the shared Cloudflare secret token (legacy break-glass access).
  const expected = await getAdminAccessToken();
  if (!expected) {
    return Response.json({ error: 'L’accès administrateur n’est pas encore configuré.' }, { status: 503 });
  }
  const candidate = typeof body.token === 'string' ? body.token : '';
  if (!candidate || candidate.length > 512 || !(await verifyAdminAccessToken(candidate, expected))) {
    await recordAuthAttempt(rateKey, now);
    return Response.json({ error: 'Code administrateur incorrect.' }, { status: 401 });
  }

  await clearAuthFailures(rateKey);
  const response = Response.json({ success: true });
  response.headers.append('Set-Cookie', await createAdminSession(request));
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
