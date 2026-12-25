import { env } from 'cloudflare:workers';
import {
  hashToken,
  hasSameOrigin,
  newSessionToken,
  requireAdmin,
} from '@/app/lib/wallet-auth';

const RESET_TTL_SECONDS = 60 * 60; // 1 hour

/**
 * Admin-only: issue a one-time password-reset link for a user account.
 * The raw token is returned once; only its hash is stored. The link is
 * meant to be shared out of band (WhatsApp, e-mail…) by the administrator.
 */
export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const admin = await requireAdmin(request);
  if (admin instanceof Response) return admin;

  let body: { email?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email || email.length > 254) {
    return Response.json({ error: 'Adresse e-mail invalide.' }, { status: 400 });
  }

  const user = await env.DB.prepare(
    'SELECT id FROM wallet_users WHERE email = ? LIMIT 1',
  )
    .bind(email)
    .first<{ id: string }>();
  if (!user) {
    return Response.json({ error: 'Aucun compte avec cette adresse e-mail.' }, { status: 404 });
  }

  const now = Math.floor(Date.now() / 1000);
  const rawToken = newSessionToken();
  await env.DB.batch([
    env.DB.prepare(
      'DELETE FROM password_resets WHERE user_id = ? AND used_at IS NULL',
    ).bind(user.id),
    env.DB.prepare(
      'INSERT INTO password_resets (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    ).bind(await hashToken(rawToken), user.id, now + RESET_TTL_SECONDS, now),
  ]);

  return Response.json(
    {
      link: `/reset-password?token=${rawToken}`,
      expiresInMinutes: RESET_TTL_SECONDS / 60,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
