import { env } from 'cloudflare:workers';
import {
  authRateLimitKey,
  authRateLimitStatus,
  hashToken,
  hasSameOrigin,
  newSessionToken,
  recordAuthAttempt,
  tooManyAttempts,
} from '@/app/lib/wallet-auth';
import { buildPasswordResetEmail, emailProviderConfigured, sendEmail } from '@/app/lib/mail';

const RESET_TTL_SECONDS = 60 * 60; // 1 hour

const GENERIC_MESSAGE =
  'Si un compte existe pour cette adresse, un e-mail de réinitialisation vient d’être envoyé.';

/**
 * Public: request a password-reset e-mail.
 * Always answers with the same message so an attacker cannot probe which
 * e-mail addresses have an account. Rate-limited by IP and by e-mail.
 */
export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }

  let body: { email?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return Response.json({ error: 'Adresse e-mail invalide.' }, { status: 400 });
  }

  if (!emailProviderConfigured()) {
    console.error('[forgot-password] aucun service e-mail configuré (SENDGRID_API_KEY / RESEND_API_KEY)');
    return Response.json(
      { error: 'Le service d’e-mail n’est pas configuré. Contactez l’administrateur.' },
      { status: 503 },
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const keys = [...new Set([
    await authRateLimitKey(request, 'forgot-password-ip'),
    await authRateLimitKey(request, 'forgot-password-identity', email),
  ])];
  for (const key of keys) {
    const retryAfter = await authRateLimitStatus(key, 8, now);
    if (retryAfter) return tooManyAttempts(retryAfter);
  }
  for (const key of keys) await recordAuthAttempt(key, now);

  const user = await env.DB.prepare(
    'SELECT id, email, name FROM wallet_users WHERE email = ? LIMIT 1',
  )
    .bind(email)
    .first<{ id: string; email: string; name: string }>();

  if (user) {
    const rawToken = newSessionToken();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM password_resets WHERE user_id = ? AND used_at IS NULL').bind(
        user.id,
      ),
      env.DB.prepare(
        'INSERT INTO password_resets (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
      ).bind(await hashToken(rawToken), user.id, now + RESET_TTL_SECONDS, now),
    ]);

    const origin = new URL(request.url).origin;
    const link = `${origin}/reset-password?token=${rawToken}`;
    const mail = buildPasswordResetEmail({
      name: user.name,
      link,
      expiresMinutes: RESET_TTL_SECONDS / 60,
    });
    const result = await sendEmail({
      to: user.email,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    });
    if (!result.ok) {
      console.error('[forgot-password] envoi échoué', result.error ?? '');
    }
  }

  return Response.json(
    { ok: true, message: GENERIC_MESSAGE },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
