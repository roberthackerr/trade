import { env } from 'cloudflare:workers';
import {
  PASSWORD_ITERATIONS,
  hashPassword,
  hashToken,
  hasSameOrigin,
} from '@/app/lib/wallet-auth';

export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }

  let body: { token?: unknown; newPassword?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }
  const token = typeof body.token === 'string' ? body.token : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
  if (!token || token.length > 512) {
    return Response.json({ error: 'Lien invalide ou expiré.' }, { status: 400 });
  }
  if (newPassword.length < 10 || newPassword.length > 200) {
    return Response.json(
      { error: 'Le nouveau mot de passe doit contenir au moins 10 caractères.' },
      { status: 400 },
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const tokenHash = await hashToken(token);
  const row = await env.DB.prepare(
    'SELECT user_id, expires_at, used_at FROM password_resets WHERE token_hash = ? LIMIT 1',
  )
    .bind(tokenHash)
    .first<{ user_id: string; expires_at: number; used_at: number | null }>();
  if (!row || row.used_at !== null || row.expires_at <= now) {
    return Response.json({ error: 'Lien invalide ou expiré.' }, { status: 401 });
  }

  const record = await hashPassword(newPassword);
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE password_resets SET used_at = ?
       WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`,
    ).bind(now, tokenHash, now),
    env.DB.prepare(
      `UPDATE wallet_users
       SET password_salt = ?, password_hash = ?, password_iterations = ?
       WHERE id = ? AND changes() = 1`,
    ).bind(record.salt, record.hash, PASSWORD_ITERATIONS, row.user_id),
    env.DB.prepare(
      'DELETE FROM wallet_sessions WHERE user_id = ? AND changes() = 1',
    ).bind(row.user_id),
  ]);
  if (!results[0]?.meta?.changes) {
    return Response.json({ error: 'Lien invalide ou expiré.' }, { status: 401 });
  }
  return Response.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
}
