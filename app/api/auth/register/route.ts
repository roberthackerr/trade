import { env } from 'cloudflare:workers';
import { isWalletCurrency } from '@/app/lib/pairs';
import {
  adminFlagForEmail,
  createUserSession,
  hashPassword,
  hasSameOrigin,
  authRateLimitKey,
  authRateLimitStatus,
  recordAuthAttempt,
  tooManyAttempts,
  PASSWORD_ITERATIONS,
} from '@/app/lib/wallet-auth';

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }

  let body: { name?: unknown; email?: unknown; password?: unknown; walletCurrency?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const walletCurrencyRaw =
    typeof body.walletCurrency === 'string' ? body.walletCurrency.trim().toUpperCase() : '';
  const walletCurrency = isWalletCurrency(walletCurrencyRaw) ? walletCurrencyRaw : 'MGA';
  const rateKey = await authRateLimitKey(request, 'wallet-register-ip');
  const now = Math.floor(Date.now() / 1000);
  const retryAfter = await authRateLimitStatus(rateKey, 8, now);
  if (retryAfter) return tooManyAttempts(retryAfter);
  if (name.length < 2 || name.length > 80) {
    await recordAuthAttempt(rateKey, now);
    return Response.json({ error: 'Le nom doit contenir entre 2 et 80 caractères.' }, { status: 400 });
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    await recordAuthAttempt(rateKey, now);
    return Response.json({ error: 'Adresse e-mail invalide.' }, { status: 400 });
  }
  if (password.length < 10 || password.length > 200) {
    await recordAuthAttempt(rateKey, now);
    return Response.json({ error: 'Le mot de passe doit contenir entre 10 et 200 caractères.' }, { status: 400 });
  }

  const id = crypto.randomUUID();
  const passwordRecord = await hashPassword(password);
  const results = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO wallet_users (id, email, name, password_salt, password_hash, password_iterations, is_admin, created_at, wallet_currency)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(email) DO NOTHING`,
    ).bind(
      id,
      email,
      name,
      passwordRecord.salt,
      passwordRecord.hash,
      PASSWORD_ITERATIONS,
      adminFlagForEmail(email),
      now,
      walletCurrency,
    ),
    env.DB.prepare(
      `INSERT INTO wallet_accounts (user_id, balance, updated_at)
       SELECT ?, 0, ? WHERE changes() = 1`,
    ).bind(id, now),
  ]);

  if (!results[0].meta.changes) {
    await recordAuthAttempt(rateKey, now);
    return Response.json({ error: 'Un compte utilise déjà cette adresse e-mail.' }, { status: 409 });
  }

  await recordAuthAttempt(rateKey, now);

  const response = Response.json({ user: { id, email, name, walletCurrency } }, { status: 201 });
  response.headers.append('Set-Cookie', await createUserSession(id, request));
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
