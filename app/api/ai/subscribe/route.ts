import { env } from 'cloudflare:workers';
import {
  authRateLimitKey,
  authRateLimitStatus,
  hasSameOrigin,
  recordAuthAttempt,
  requireWalletUser,
  tooManyAttempts,
} from '@/app/lib/wallet-auth';
import { getSiteSettings } from '@/app/lib/site-settings';
import { notifyUser, userWalletCurrency } from '@/app/lib/notifications';
import { getFxSnapshot } from '@/app/lib/fx-server';
import { ensureCurrencyFunds } from '@/app/lib/wallet-auto-convert';
import { pairRate, type AnyCurrency } from '@/app/lib/pairs';
import { ceilDiv, executeSpotTrade, MICRO, type FxSnapshot } from '@/app/lib/trade-exec';

/**
 * Buy (or extend) the NRBTrade Master AI pass. The configured price in
 * whole Ariary is converted to the user's preferred wallet currency and
 * deducted from that currency's balance atomically; access is extended by
 * the configured duration from the current expiry (or from now when expired/absent).
 */
export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const rateKey = await authRateLimitKey(request, 'ai-subscribe', user.id);
  const rateNow = Math.floor(Date.now() / 1000);
  const retryAfter = await authRateLimitStatus(rateKey, 10, rateNow);
  if (retryAfter) return tooManyAttempts(retryAfter);
  await recordAuthAttempt(rateKey, rateNow);

  const site = await getSiteSettings();
  if (!site.aiEnabled) {
    return Response.json(
      { error: 'La fonction IA est temporairement désactivée.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const priceMga = site.aiPriceMga;
  const durationSec = site.aiDurationDays * 86_400;

  // Get user's preferred wallet currency
  const userCurrency = await userWalletCurrency(user.id) as AnyCurrency;

  const current = await env.DB.prepare(
    'SELECT expires_at FROM wallet_ai_access WHERE user_id = ? LIMIT 1',
  )
    .bind(user.id)
    .first<{ expires_at: number }>();
  const baseExpiry = current && current.expires_at > now ? current.expires_at : now;
  const newExpiry = baseExpiry + durationSec;

  let priceInCurrency: number;
  let currencyToDeduct: AnyCurrency = userCurrency;

  if (priceMga > 0) {
    const snapshot = await getFxSnapshot();
    if (!snapshot) {
      return Response.json(
        { error: 'Cours indisponible, réessayez dans un instant.' },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    // Convert MGA price to user's currency
    if (userCurrency === 'MGA') {
      priceInCurrency = priceMga;
    } else {
      const pair = pairRate(snapshot.quotes, 'MGA', userCurrency);
      if (!pair || !Number.isFinite(pair.mid) || !(pair.mid > 0)) {
        return Response.json(
          { error: 'Taux de change indisponible pour cette devise.' },
          { status: 502, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      // pair.mid = valeur d'1 MGA dans la devise de l'utilisateur.
      priceInCurrency = Math.ceil(priceMga * pair.mid * 1_000_000) / 1_000_000;
    }

    const requiredMicro = BigInt(Math.max(1, Math.round(priceInCurrency * 1_000_000)));

    // Ensure user has enough in their preferred currency (with auto-convert if needed)
    const ensured = await ensureCurrencyFunds({
      userId: user.id,
      currency: userCurrency,
      requiredMicro,
      snapshot,
      now,
    });

    if (!ensured.ok) {
      return Response.json(
        {
          error: ensured.error,
          code: 'AI_INSUFFICIENT_BALANCE',
          priceMga,
          priceInCurrency,
          currency: userCurrency,
        },
        { status: 409, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  } else {
    priceInCurrency = 0;
  }

  // Deduct from the appropriate currency account
  const statements: ReturnType<typeof env.DB.prepare>[] = [];
  if (priceInCurrency > 0) {
    if (currencyToDeduct === 'MGA') {
      statements.push(
        env.DB.prepare(
          `UPDATE wallet_accounts SET balance = balance - ?, updated_at = ?
           WHERE user_id = ? AND balance >= ?`,
        ).bind(priceInCurrency, now, user.id, priceInCurrency),
      );
    } else {
      // Deduct from holdings for crypto/foreign currencies
      const priceMicro = BigInt(Math.round(priceInCurrency * 1_000_000));
      statements.push(
        env.DB.prepare(
          `UPDATE wallet_holdings SET amount_micro = amount_micro - ?, updated_at = ?
           WHERE user_id = ? AND currency = ? AND amount_micro >= ?`,
        ).bind(priceMicro, now, user.id, currencyToDeduct, priceMicro),
      );
    }
  }

  statements.push(
    env.DB.prepare(
      `INSERT INTO wallet_ai_access (user_id, status, expires_at, source, created_at, updated_at)
       SELECT ?, 'active', ?, 'purchase', ?, ?
       ${priceInCurrency > 0 ? `WHERE changes() = 1` : ``}
       ON CONFLICT(user_id) DO UPDATE SET
         status = 'active',
         expires_at = excluded.expires_at,
         source = excluded.source,
         updated_at = excluded.updated_at`,
    ).bind(user.id, newExpiry, now, now),
  );

  const results = await env.DB.batch(statements);
  if (priceInCurrency > 0 && !results[0]?.meta?.changes) {
    return Response.json(
      {
        error: `Solde insuffisant en ${currencyToDeduct} : l'accès IA coûte ${priceInCurrency.toLocaleString('fr-FR')} ${currencyToDeduct}.`,
        code: 'AI_INSUFFICIENT_BALANCE',
        priceMga,
        priceInCurrency,
        currency: userCurrency,
      },
      { status: 409, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  await notifyUser({
    userId: user.id,
    type: 'ai_access',
    title: 'NRBTrade Master AI activé',
    body: `Votre accès IA est actif jusqu'au ${new Date(newExpiry * 1000).toLocaleDateString('fr-FR')}.`,
    link: '/chart',
  });

  return Response.json(
    {
      access: { active: true, expiresAt: newExpiry },
      priceMga,
      priceInCurrency,
      currency: userCurrency,
      durationDays: site.aiDurationDays,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
