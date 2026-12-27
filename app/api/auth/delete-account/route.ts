import { env } from 'cloudflare:workers';
import {
  authRateLimitKey,
  authRateLimitStatus,
  getPasswordRecord,
  hasSameOrigin,
  recordAuthAttempt,
  requireWalletUser,
  tooManyAttempts,
  userSessionCookie,
  verifyPassword,
} from '@/app/lib/wallet-auth';
import { destroyKycDocument } from '@/app/lib/cloudinary';

/**
 * Permanently delete the signed-in user's account and every row attached to
 * it. Requires both the current password and the explicit confirmation word
 * "SUPPRIMER" so a single careless click can never destroy an account.
 */
export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const rateKey = await authRateLimitKey(request, 'delete-account', user.id);
  const now = Math.floor(Date.now() / 1000);
  const retryAfter = await authRateLimitStatus(rateKey, 5, now);
  if (retryAfter) return tooManyAttempts(retryAfter);
  await recordAuthAttempt(rateKey, now);

  let body: { password?: unknown; confirm?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }
  const password = typeof body.password === 'string' ? body.password : '';
  const confirm = typeof body.confirm === 'string' ? body.confirm.trim().toUpperCase() : '';
  if (confirm !== 'SUPPRIMER') {
    return Response.json(
      { error: 'Tapez SUPPRIMER pour confirmer la suppression définitive.' },
      { status: 400 },
    );
  }
  if (!password) {
    return Response.json({ error: 'Mot de passe requis.' }, { status: 400 });
  }

  const record = await getPasswordRecord(user.id);
  if (!record) {
    return Response.json({ error: 'Compte introuvable.' }, { status: 404 });
  }
  const valid = await verifyPassword(
    password,
    record.password_salt,
    record.password_hash,
    record.password_iterations,
  );
  if (!valid) {
    return Response.json({ error: 'Mot de passe incorrect.' }, { status: 401 });
  }

  // Collect KYC document ids before the rows disappear so Cloudinary assets
  // can be destroyed as well (best effort).
  const kyc = await env.DB.prepare(
    'SELECT document_front_id, document_back_id, selfie_id FROM kyc_submissions WHERE user_id = ? LIMIT 1',
  )
    .bind(user.id)
    .first<{
      document_front_id: string | null;
      document_back_id: string | null;
      selfie_id: string | null;
    }>();
  const docIds = [kyc?.document_front_id, kyc?.document_back_id, kyc?.selfie_id].filter(
    (id): id is string => typeof id === 'string' && id.length > 0,
  );

  // Delete dependants before parents so foreign keys never block the cleanup.
  const userId = user.id;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM wallet_ledger WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM wallet_requests WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM wallet_crypto_deposits WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM wallet_crypto_withdrawals WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM wallet_crypto_addresses WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM wallet_leverage_positions WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM wallet_holdings WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM wallet_trades WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM wallet_notifications WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM wallet_ai_predictions WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM wallet_ai_access WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM wallet_adjustments WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM demo_trades WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM demo_holdings WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM demo_accounts WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM kyc_submissions WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM wallet_sessions WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM user_avatars WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM wallet_accounts WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM wallet_users WHERE id = ?').bind(userId),
  ]);

  await Promise.allSettled(docIds.map((id) => destroyKycDocument(id)));

  return Response.json(
    { success: true },
    {
      headers: {
        'Cache-Control': 'no-store',
        'Set-Cookie': userSessionCookie('', request, 0),
      },
    },
  );
}
