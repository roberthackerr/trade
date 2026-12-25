import { env } from 'cloudflare:workers';
import { getFxSnapshot } from '@/app/lib/fx-server';
import { isAnyCurrency, type AnyCurrency } from '@/app/lib/pairs';
import {
  ensureDemoAccount,
  getDemoBalances,
  getDemoHoldings,
} from '@/app/lib/demo-trading';
import { getBalances, getHoldings } from '@/app/lib/trading';
import {
  executeSpotTrade,
  toMicro,
} from '@/app/lib/trade-exec';
import {
  authRateLimitKey,
  authRateLimitStatus,
  hasSameOrigin,
  recordAuthAttempt,
  requireWalletUser,
  tooManyAttempts,
} from '@/app/lib/wallet-auth';

/**
 * Convert a wallet balance from one currency to another.
 *
 * Backward compatible payloads:
 * - `{ currency, amount? }`: convert `currency` to MGA (Ariary),
 *   the historical "Convertir en Ar" sweep used by the wallet panel.
 * - `{ fromCurrency, toCurrency, amount? }`: convert any held currency
 *   (MGA, USD, BTC...) into any other — e.g. a crypto/USD balance into the
 *   user's own wallet currency on /convert.
 *
 * It executes a normal sell `from/to` trade and is never blocked by
 * per-pair minimums or a disabled pair: sweeping a balance must always work.
 * Amounts locked in open timed positions cannot be converted.
 */
export async function POST(request: Request) {
  if (!hasSameOrigin(request)) {
    return Response.json({ error: 'Requête refusée.' }, { status: 403 });
  }
  const user = await requireWalletUser(request);
  if (user instanceof Response) return user;

  const rateKey = await authRateLimitKey(request, 'wallet-convert', user.id);
  const rateNow = Math.floor(Date.now() / 1000);
  const retryAfter = await authRateLimitStatus(rateKey, 60, rateNow);
  if (retryAfter) return tooManyAttempts(retryAfter);
  await recordAuthAttempt(rateKey, rateNow);

  let body: {
    currency?: unknown;
    fromCurrency?: unknown;
    toCurrency?: unknown;
    amount?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return Response.json({ error: 'Données invalides.' }, { status: 400 });
  }

  const fromRaw =
    typeof body.fromCurrency === 'string'
      ? body.fromCurrency.trim().toUpperCase()
      : typeof body.currency === 'string'
        ? body.currency.trim().toUpperCase()
        : '';
  const toRaw =
    typeof body.toCurrency === 'string' && body.toCurrency.trim()
      ? body.toCurrency.trim().toUpperCase()
      : 'MGA';
  if (!isAnyCurrency(fromRaw) || !isAnyCurrency(toRaw) || fromRaw === toRaw) {
    return Response.json(
      { error: 'Choisissez une devise à convertir et une devise de destination différentes.' },
      { status: 400 },
    );
  }
  const fromCurrency = fromRaw as AnyCurrency;
  const toCurrency = toRaw as AnyCurrency;
  const demoMode = user.demo_mode === 1;
  const holdingsTable = demoMode ? 'demo_holdings' : 'wallet_holdings';
  const accountsTable = demoMode ? 'demo_accounts' : 'wallet_accounts';
  const tradesTable = demoMode ? 'demo_trades' : 'wallet_trades';

  const now = Math.floor(Date.now() / 1000);
  if (demoMode) await ensureDemoAccount(user.id, now);

  // Available balance: holdings for foreign currencies; the integer Ariary
  // account for MGA. Timed-position amounts stay locked either way.
  const [holding, account, lockedRow] = await Promise.all([
    fromCurrency === 'MGA'
      ? Promise.resolve(null)
      : env.DB.prepare(
          `SELECT amount_micro FROM ${holdingsTable} WHERE user_id = ? AND currency = ? LIMIT 1`,
        )
          .bind(user.id, fromCurrency)
          .first<{ amount_micro: number }>(),
    fromCurrency === 'MGA'
      ? env.DB.prepare(
          `SELECT balance FROM ${accountsTable} WHERE user_id = ? LIMIT 1`,
        )
          .bind(user.id)
          .first<{ balance: number }>()
      : Promise.resolve(null),
    env.DB.prepare(
      `SELECT COALESCE(SUM(amount_micro), 0) AS locked
       FROM ${tradesTable}
       WHERE user_id = ? AND side = 'buy' AND base_currency = ?
         AND expiry_status IN ('open', 'closing') AND expires_at IS NOT NULL`,
    )
      .bind(user.id, fromCurrency)
      .first<{ locked: number }>(),
  ]);
  const holdingMicro =
    fromCurrency === 'MGA'
      ? Math.max(0, Number(account?.balance ?? 0)) * 1_000_000
      : Math.max(0, Number(holding?.amount_micro ?? 0));
  if (holdingMicro <= 0) {
    return Response.json(
      { error: `Aucun solde ${fromCurrency} à convertir.` },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const lockedMicro = Math.max(0, Number(lockedRow?.locked ?? 0));
  const availableMicro = Math.max(0, holdingMicro - lockedMicro);
  if (availableMicro <= 0) {
    return Response.json(
      { error: `Le solde ${fromCurrency} est utilisé par une position ouverte.` },
      { status: 409, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let baseMicro = BigInt(availableMicro);
  if (body.amount !== undefined && body.amount !== null && body.amount !== '') {
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return Response.json({ error: 'Montant invalide.' }, { status: 400 });
    }
    const requested = toMicro(amount, fromCurrency);
    if (requested <= BigInt(0)) {
      return Response.json({ error: 'Montant trop petit.' }, { status: 400 });
    }
    if (requested > BigInt(availableMicro)) {
      return Response.json(
        { error: `Solde ${fromCurrency} insuffisant.` },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    baseMicro = requested;
  }

  const snapshot = await getFxSnapshot();
  if (!snapshot) {
    return Response.json(
      { error: 'Cours indisponible, réessayez dans un instant.' },
      { status: 502 },
    );
  }

  const outcome = await executeSpotTrade({
    userId: user.id,
    demoMode,
    base: fromCurrency,
    quote: toCurrency,
    side: 'sell',
    baseMicro,
    snapshot,
    now,
    // Sweeping a balance must not be blocked by order minimums.
    minBaseMicro: 1,
    minTotalMga: 1,
    silent: true,
  });
  if (!outcome.ok) {
    return Response.json(
      { error: outcome.error },
      { status: outcome.status, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const [balances, holdings] = demoMode
    ? await Promise.all([getDemoBalances(user.id), getDemoHoldings(user.id)])
    : await Promise.all([getBalances(user.id), getHoldings(user.id)]);

  return Response.json(
    {
      converted: true,
      currency: fromCurrency,
      fromCurrency,
      toCurrency,
      amount: outcome.trade.amount,
      rate: outcome.trade.rate,
      // `mga` kept for backward compatibility (amount received when the
      // destination is MGA); `toAmount` is always the amount received.
      mga: outcome.trade.quoteAmount,
      toAmount: outcome.trade.quoteAmount,
      quoteAmount: outcome.trade.quoteAmount,
      balances,
      holdings,
      demo: demoMode,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
