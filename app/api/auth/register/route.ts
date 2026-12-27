import { env } from 'cloudflare:workers';
import { isWalletCurrency } from '@/app/lib/pairs';
import { normalizeUsername } from '@/app/lib/profile-shared';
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

  let body: {
    name?: unknown;
    username?: unknown;
    email?: unknown;
    password?: unknown;
    walletCurrency?: unknown;
  };
  try {
    body = await request.json() as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const usernameRaw = typeof body.username === 'string' ? body.username.trim() : '';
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
  let username: string | null = null;
  if (usernameRaw) {
    username = normalizeUsername(usernameRaw);
    if (!username) {
      await recordAuthAttempt(rateKey, now);
      return Response.json(
        { error: 'Nom d’utilisateur invalide (3 à 20 caractères : lettres, chiffres, _).' },
        { status: 400 },
      );
    }
    const taken = await env.DB.prepare(
      'SELECT id FROM wallet_users WHERE username = ? COLLATE NOCASE LIMIT 1',
    )
      .bind(username)
      .first<{ id: string }>();
    if (taken) {
      await recordAuthAttempt(rateKey, now);
      return Response.json({ error: 'Ce nom d’utilisateur est déjà pris.' }, { status: 409 });
    }
  }

  const id = crypto.randomUUID();
  const passwordRecord = await hashPassword(password);
  let results: { meta?: { changes?: number } }[];
  try {
    results = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO wallet_users (id, email, name, username, password_salt, password_hash, password_iterations, is_admin, created_at, wallet_currency)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(email) DO NOTHING`,
      ).bind(
        id,
        email,
        name,
        username,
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
  } catch {
    await recordAuthAttempt(rateKey, now);
    return Response.json({ error: 'Ce nom d’utilisateur est déjà pris.' }, { status: 409 });
  }

  if (!results[0]?.meta?.changes) {
    await recordAuthAttempt(rateKey, now);
    return Response.json({ error: 'Un compte utilise déjà cette adresse e-mail.' }, { status: 409 });
  }

  await recordAuthAttempt(rateKey, now);

  const response = Response.json(
    { user: { id, email, name, username, walletCurrency } },
    { status: 201 },
  );
  response.headers.append('Set-Cookie', await createUserSession(id, request));
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
