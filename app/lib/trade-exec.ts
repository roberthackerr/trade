import { env } from 'cloudflare:workers';
import { getFxSnapshot } from './fx-server';
import {
  notifyUser,
  userWalletCurrency,
  convertToWalletCurrency,
  formatMoneyUnits,
} from './notifications';
import { isWalletCurrency, pairRate, type AnyCurrency } from './pairs';
import { normalizeTradeSource, type TradeSource, type TradeStrategy } from './site-shared';
import { getHoldings } from './trading';

export const MICRO = BigInt(1_000_000);
export const MIN_TOTAL_MGA = 1_000;
export const MAX_TOTAL_MGA = 1_000_000_000;
export const MIN_BASE_MICRO = 1; // technical floor only; admin MGA minimum governs
export const MAX_AMOUNT = 10_000_000;

/**
 * Allowed position validity durations (seconds). 0 = no expiry (spot hold).
 * Kept short and explicit so a client can never create an absurd timestamp.
 */
export const POSITION_DURATIONS: { sec: number; key: string }[] = [
  { sec: 15, key: '15s' },
  { sec: 60, key: '1m' },
  { sec: 300, key: '5m' },
  { sec: 900, key: '15m' },
  { sec: 3_600, key: '1h' },
  { sec: 86_400, key: '1d' },
  { sec: 604_800, key: '1w' },
  { sec: 2_592_000, key: '30d' },
];

const ALLOWED_DURATIONS = new Set(POSITION_DURATIONS.map((d) => d.sec));

export function normalizeDurationSec(
  raw: unknown,
  allowed?: readonly number[],
): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const sec = Math.round(n);
  const allowedSet = allowed ? new Set(allowed) : ALLOWED_DURATIONS;
  return allowedSet.has(sec) ? sec : 0;
}

export type FxSnapshot = Awaited<ReturnType<typeof getFxSnapshot>>;

export interface LegRates {
  rateMga: number;
  bidMga: number;
  askMga: number;
}

const MGA_LEG: LegRates = { rateMga: 1, bidMga: 1, askMga: 1 };

export function legOf(snapshot: FxSnapshot, code: AnyCurrency): LegRates | null {
  if (code === 'MGA') return MGA_LEG;
  const q = snapshot?.quotes[code];
  if (!q || !(q.rateMga > 0) || !(q.bidMga > 0) || !(q.askMga > 0)) return null;
  return q;
}

export function ceilDiv(value: bigint, divisor: bigint): bigint {
  return (value + divisor - BigInt(1)) / divisor;
}

export function toMicro(amount: number, code: AnyCurrency): bigint {
  if (code === 'MGA') return BigInt(Math.round(amount)) * MICRO;
  return BigInt(Math.round(amount * 1_000_000));
}

export interface ExecutedTrade {
  id: string;
  base: AnyCurrency;
  quote: AnyCurrency;
  strategy: TradeStrategy;
  side: 'buy' | 'sell';
  amountMicro: number;
  amount: number;
  quoteAmountMicro: number;
  quoteAmount: number;
  rate: number;
  totalMga: number;
  createdAt: number;
  expiresAt: number | null;
}

export type TradeOutcome =
  | { ok: true; trade: ExecutedTrade }
  | { ok: false; status: number; error: string };

/**
 * Execute one spot order against the given snapshot. Prices always come from
 * the server snapshot, never from the client. Used directly for live orders,
 * for the internal MGA -> quote funding leg, and for automatic expiry closes.
 */
export async function executeSpotTrade(input: {
  userId: string;
  demoMode: boolean;
  base: AnyCurrency;
  quote: AnyCurrency;
  side: 'buy' | 'sell';
  /** Trading strategy (defaults to spot for internal/funding legs). */
  strategy?: TradeStrategy;
  baseMicro: bigint;
  snapshot: FxSnapshot;
  now: number;
  /** Unix seconds after which the position is auto-closed (buy orders only). */
  expiresAt?: number | null;
  /** Admin-configured limits (fall back to the platform defaults). */
  minBaseMicro?: number;
  minTotalMga?: number;
  /** Internal conversion sweeps stay silent (no gain/loss notification). */
  silent?: boolean;
  /** Who initiated this execution: manual user order (default) or automated bot. */
  source?: TradeSource;
  /** True for funding/settlement legs derived from another order. */
  internal?: boolean;
}): Promise<TradeOutcome> {
  const { userId, demoMode, base, quote, side, baseMicro, snapshot, now } = input;
  const minBaseMicro = input.minBaseMicro ?? MIN_BASE_MICRO;
  const minTotalMga = input.minTotalMga ?? MIN_TOTAL_MGA;
  if (baseMicro < BigInt(minBaseMicro)) {
    const units = minBaseMicro / 1_000_000;
    const label = Number.isInteger(units)
      ? String(units)
      : units.toLocaleString('fr-FR', { maximumFractionDigits: 6 });
    return {
      ok: false,
      status: 400,
      error: `Montant minimum : ${label} unité de devise.`,
    };
  }
  if (!snapshot) {
    return { ok: false, status: 502, error: 'Cours indisponible, réessayez dans un instant.' };
  }
  const baseLeg = legOf(snapshot, base);
  const quoteLeg = legOf(snapshot, quote);
  const pair = pairRate(snapshot.quotes, base, quote);
  if (!baseLeg || !quoteLeg || !pair || !(pair.mid > 0)) {
    return { ok: false, status: 502, error: 'Cours indisponible, réessayez dans un instant.' };
  }

  // Buy: pays the ask on base and the bid on quote. Sell: the reverse.
  // pairRate neutralises the USD corridor spread on non-MGA crosses so it is
  // never stacked twice (BTC/USD, EUR/USD, XAU/USD...).
  const price = side === 'buy' ? pair.ask : pair.bid;
  const rateMicro = Math.round(price * 1_000_000);
  if (!(rateMicro > 0)) {
    return { ok: false, status: 502, error: 'Cours indisponible, réessayez dans un instant.' };
  }

  const product = baseMicro * BigInt(rateMicro);
  let quoteMicro =
    side === 'buy'
      ? ceilDiv(product, MICRO) // buyer never underpays
      : product / MICRO; // seller never over-receives

  if (quote === 'MGA') {
    // Ariary balances are whole ariary: round the quote leg to 1 MGA.
    const quoteUnits =
      side === 'buy' ? ceilDiv(quoteMicro, MICRO) : quoteMicro / MICRO;
    if (quoteUnits <= BigInt(0)) {
      return { ok: false, status: 400, error: 'Montant trop petit pour cet ordre.' };
    }
    quoteMicro = quoteUnits * MICRO;
  }
  if (quoteMicro <= BigInt(0)) {
    return { ok: false, status: 400, error: 'Montant trop petit pour cet ordre.' };
  }

  // MGA-equivalent value of the quote leg (for limits, history, P&L).
  const rawTotalMga =
    quote === 'MGA'
      ? Number(quoteMicro / MICRO)
      : (Number(quoteMicro) / 1_000_000) * quoteLeg.rateMga;
  const totalMga = quote === 'MGA' ? rawTotalMga : Math.ceil(rawTotalMga);
  if (rawTotalMga + 1e-6 < minTotalMga) {
    return {
      ok: false,
      status: 400,
      error: `Montant minimum : ${minTotalMga.toLocaleString('fr-FR')} Ar.`,
    };
  }
  if (totalMga > MAX_TOTAL_MGA) {
    return { ok: false, status: 400, error: 'Montant maximum par ordre atteint.' };
  }

  const tradeId = crypto.randomUUID();
  const strategy: TradeStrategy = input.strategy === 'margin' ? 'margin' : 'spot';
  const source: TradeSource = input.source === 'bot' ? 'bot' : 'manual';
  const isInternal = input.internal === true ? 1 : 0;
  const accountsTable = demoMode ? 'demo_accounts' : 'wallet_accounts';
  const holdingsTable = demoMode ? 'demo_holdings' : 'wallet_holdings';
  const tradesTable = demoMode ? 'demo_trades' : 'wallet_trades';
  const expiresAt =
    side === 'buy' && input.expiresAt && input.expiresAt > now
      ? Math.round(input.expiresAt)
      : null;

  const debitCode: AnyCurrency = side === 'buy' ? quote : base;
  const debitMicro = side === 'buy' ? quoteMicro : baseMicro;
  const creditCode: AnyCurrency = side === 'buy' ? base : quote;
  const creditMicro = side === 'buy' ? baseMicro : quoteMicro;

  const debitStatement =
    debitCode === 'MGA'
      ? env.DB.prepare(
          `UPDATE ${accountsTable} SET balance = balance - ?, updated_at = ? WHERE user_id = ? AND balance >= ?`,
        ).bind(
          Number(debitMicro / MICRO),
          now,
          userId,
          Number(debitMicro / MICRO),
        )
      : env.DB.prepare(
          `UPDATE ${holdingsTable} SET amount_micro = amount_micro - ?, updated_at = ? WHERE user_id = ? AND currency = ? AND amount_micro >= ?`,
        ).bind(Number(debitMicro), now, userId, debitCode, Number(debitMicro));

  const creditStatement =
    creditCode === 'MGA'
      ? env.DB.prepare(
          `INSERT INTO ${accountsTable} (user_id, balance, updated_at)
           SELECT ?, ?, ? WHERE changes() = 1
           ON CONFLICT(user_id) DO UPDATE SET
             balance = ${accountsTable}.balance + excluded.balance,
             updated_at = excluded.updated_at`,
        ).bind(userId, Number(creditMicro / MICRO), now)
      : env.DB.prepare(
          `INSERT INTO ${holdingsTable} (user_id, currency, amount_micro, updated_at)
           SELECT ?, ?, ?, ? WHERE changes() = 1
           ON CONFLICT(user_id, currency) DO UPDATE SET
             amount_micro = ${holdingsTable}.amount_micro + excluded.amount_micro,
             updated_at = excluded.updated_at`,
        ).bind(userId, creditCode, Number(creditMicro), now);

  const tradeStatement = env.DB.prepare(
    `INSERT INTO ${tradesTable}
       (id, user_id, currency, side, strategy, amount_micro, rate_micro, total_mga,
        base_currency, quote_currency, quote_amount_micro, created_at,
        expires_at, expiry_status, source, is_internal)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1`,
  ).bind(
    tradeId,
    userId,
    base,
    side,
    strategy,
    Number(baseMicro),
    rateMicro,
    totalMga,
    base,
    quote,
    Number(quoteMicro),
    now,
    expiresAt,
    expiresAt ? 'open' : null,
    source,
    isInternal,
  );

  // Realized PnL on sells (real portfolio only): the weighted-average cost
  // of the base holding before this sale, compared with the MGA value of
  // the proceeds. Conversion sweeps pass `silent` and never notify.
  let realizedPnlMga: number | null = null;
  let realizedPnlPct = 0;
  if (side === 'sell' && !demoMode && !input.silent) {
    const holding = (await getHoldings(userId)).find((h) => h.currency === base);
    const avgRateMga = holding?.avgRateMga ?? null;
    if (avgRateMga && avgRateMga > 0) {
      const costMga = avgRateMga * (Number(baseMicro) / 1_000_000);
      if (costMga > 0) {
        realizedPnlMga = totalMga - costMga;
        realizedPnlPct = (realizedPnlMga / costMga) * 100;
      }
    }
  }

  const results = await env.DB.batch([
    debitStatement,
    creditStatement,
    tradeStatement,
  ]);
  if (!results[0]?.meta?.changes) {
    return {
      ok: false,
      status: 409,
      error:
        side === 'buy'
          ? `Solde ${quote} insuffisant pour cet ordre.`
          : `Quantité insuffisante en ${base} pour cette vente.`,
    };
  }

  if (realizedPnlMga !== null && Math.abs(realizedPnlMga) >= 1) {
    const gain = realizedPnlMga > 0;
    // Show the gain/loss in the user's own wallet currency, not always MGA/USD.
    const walletCurrency = await userWalletCurrency(userId);
    const converted = convertToWalletCurrency(
      realizedPnlMga,
      'MGA',
      walletCurrency,
      snapshot.quotes,
    );
    await notifyUser({
      userId,
      type: gain ? 'gain' : 'loss',
      title: gain ? 'Gain réalisé' : 'Perte réalisée',
      body: `${base}/${quote} · ${gain ? '+' : '−'}${formatMoneyUnits(Math.abs(converted.amount), converted.currency)} ${converted.currency} (${gain ? '+' : ''}${realizedPnlPct.toFixed(2)} %)`,
      amountMicro: Math.round(converted.amount * 1_000_000),
      currency: converted.currency,
      link: '/wallet/history',
    });
  }

  return {
    ok: true,
    trade: {
      id: tradeId,
      base,
      quote,
      strategy,
      side,
      amountMicro: Number(baseMicro),
      amount: Number(baseMicro) / 1_000_000,
      quoteAmountMicro: Number(quoteMicro),
      quoteAmount: Number(quoteMicro) / 1_000_000,
      rate: rateMicro / 1_000_000,
      totalMga,
      createdAt: now,
      expiresAt,
    },
  };
}

export type CloseTimedOutcome =
  | {
      ok: true;
      trade: ExecutedTrade;
      originalTradeId: string;
      /** Proceeds actually credited after settlement into the wallet currency. */
      settlement: { currency: AnyCurrency; amount: number } | null;
    }
  | { ok: false; status: number; error: string };

/**
 * Cancel a timed buy position early: close it at the current bid right away
 * and settle the proceeds into the user's wallet currency. Idempotent thanks
 * to the same atomic claim/lease used by automatic expiry.
 */
export async function closeTimedTradeEarly(input: {
  userId: string;
  demoMode: boolean;
  tradeId: string;
  snapshot: FxSnapshot | null;
  now: number;
  settleCurrency?: AnyCurrency;
}): Promise<CloseTimedOutcome> {
  const tradesTable = input.demoMode ? 'demo_trades' : 'wallet_trades';
  const holdingsTable = input.demoMode ? 'demo_holdings' : 'wallet_holdings';
  const row = await env.DB.prepare(
    `SELECT id, base_currency, quote_currency, strategy, amount_micro, expires_at, source
     FROM ${tradesTable}
     WHERE id = ? AND user_id = ? AND side = 'buy'
       AND expiry_status = 'open' AND expires_at IS NOT NULL
       AND is_internal = 0
     LIMIT 1`,
  )
    .bind(input.tradeId, input.userId)
    .first<{
      id: string;
      base_currency: string | null;
      quote_currency: string | null;
      strategy: string | null;
      amount_micro: number;
      expires_at: number;
      source?: string | null;
    }>();
  if (!row) {
    return { ok: false, status: 404, error: 'Position introuvable ou déjà clôturée.' };
  }
  if (!input.snapshot) {
    return { ok: false, status: 502, error: 'Cours indisponible, réessayez dans un instant.' };
  }
  const baseRaw = row.base_currency ?? '';
  const quoteRaw = row.quote_currency ?? '';
  if (!baseRaw || !quoteRaw) {
    return { ok: false, status: 409, error: 'Position invalide.' };
  }
  const base = baseRaw as AnyCurrency;
  const quote = quoteRaw as AnyCurrency;
  const strategy: TradeStrategy = row.strategy === 'margin' ? 'margin' : 'spot';
  const source = normalizeTradeSource(row.source);

  // Claim the position so automatic expiry cannot close it at the same time.
  const claim = await env.DB.prepare(
    `UPDATE ${tradesTable}
     SET expiry_status = 'closing', expires_at = ?
     WHERE id = ? AND user_id = ? AND expiry_status = 'open' AND expires_at IS NOT NULL`,
  )
    .bind(input.now + EXPIRY_LEASE_SEC, row.id, input.userId)
    .run();
  if (!claim.meta?.changes) {
    return { ok: false, status: 409, error: 'Cette position est déjà clôturée.' };
  }

  const revert = async () => {
    await env.DB.prepare(
      `UPDATE ${tradesTable}
       SET expiry_status = 'open', expires_at = ?
       WHERE id = ? AND user_id = ? AND expiry_status = 'closing'`,
    )
      .bind(row.expires_at, row.id, input.userId)
      .run();
  };

  try {
    const holding = await env.DB.prepare(
      `SELECT amount_micro FROM ${holdingsTable} WHERE user_id = ? AND currency = ? LIMIT 1`,
    )
      .bind(input.userId, base)
      .first<{ amount_micro: number }>();
    const available = Math.max(0, Number(holding?.amount_micro ?? 0));
    const sellMicro = Math.min(Number(row.amount_micro), available);
    if (sellMicro < MIN_BASE_MICRO) {
      await revert();
      return {
        ok: false,
        status: 409,
        error: `Quantité insuffisante en ${base} : la position est déjà vendue.`,
      };
    }

    const outcome = await executeSpotTrade({
      userId: input.userId,
      demoMode: input.demoMode,
      base,
      quote,
      side: 'sell',
      strategy,
      baseMicro: BigInt(sellMicro),
      snapshot: input.snapshot,
      now: input.now,
      source,
      internal: true,
    });
    if (!outcome.ok) {
      await revert();
      return { ok: false, status: outcome.status, error: outcome.error };
    }

    let settleCurrency = input.settleCurrency;
    if (!settleCurrency) {
      const pref = await env.DB.prepare(
        'SELECT wallet_currency FROM wallet_users WHERE id = ? LIMIT 1',
      )
        .bind(input.userId)
        .first<{ wallet_currency: string | null }>();
      settleCurrency = isWalletCurrency(pref?.wallet_currency)
        ? pref.wallet_currency
        : 'MGA';
    }
    let settlement: { currency: AnyCurrency; amount: number } | null = null;
    if (quote !== settleCurrency && outcome.trade.quoteAmountMicro > 0) {
      const conv = await executeSpotTrade({
        userId: input.userId,
        demoMode: input.demoMode,
        base: quote,
        quote: settleCurrency,
        side: 'sell',
        baseMicro: BigInt(outcome.trade.quoteAmountMicro),
        snapshot: input.snapshot,
        now: input.now,
        minBaseMicro: 1,
        minTotalMga: 1,
        silent: true,
        source,
        internal: true,
      });
      if (conv.ok) {
        settlement = { currency: settleCurrency, amount: conv.trade.quoteAmount };
      }
    }

    await env.DB.prepare(
      `UPDATE ${tradesTable}
       SET expiry_status = 'closed', closed_at = ?, close_trade_id = ?,
           close_rate_micro = ?, expires_at = ?
       WHERE id = ? AND user_id = ?`,
    )
      .bind(
        input.now,
        outcome.trade.id,
        Math.round(outcome.trade.rate * 1_000_000),
        row.expires_at,
        row.id,
        input.userId,
      )
      .run();

    return { ok: true, trade: outcome.trade, originalTradeId: row.id, settlement };
  } catch (error) {
    await revert();
    throw error;
  }
}

interface DueRow {
  id: string;
  base_currency: string | null;
  quote_currency: string | null;
  strategy: string | null;
  amount_micro: number;
  expires_at: number;
  source?: string | null;
}

/** Lease duration (seconds) so a crashed request never strands a position. */
const EXPIRY_LEASE_SEC = 120;
const EXPIRY_RETRY_SEC = 60;
const EXPIRY_BATCH = 10;

export interface ExpiryResult {
  closed: number;
  cancelled: number;
  pending: number;
}

/**
 * Lazy, idempotent expiry of timed positions for one user.
 *
 * Cost when nothing is due: one indexed SELECT on (expiry_status, expires_at).
 * Only when a position is due do we fetch the price snapshot and execute the
 * closing sell at market. Each position is claimed atomically before closing
 * and carries a short lease so a worker that dies mid-close is retried, never
 * duplicated or stuck. No cron, no background loop.
 */
export async function expireDuePositions(input: {
  userId: string;
  demoMode: boolean;
  now?: number;
  snapshot?: FxSnapshot | null;
  /** Currency the proceeds are settled into (defaults to the user's wallet currency). */
  settleCurrency?: AnyCurrency;
}): Promise<ExpiryResult> {
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const tradesTable = input.demoMode ? 'demo_trades' : 'wallet_trades';
  const holdingsTable = input.demoMode ? 'demo_holdings' : 'wallet_holdings';
  let settleCurrency = input.settleCurrency;
  if (!settleCurrency) {
    const pref = await env.DB.prepare(
      'SELECT wallet_currency FROM wallet_users WHERE id = ? LIMIT 1',
    )
      .bind(input.userId)
      .first<{ wallet_currency: string | null }>();
    settleCurrency = isWalletCurrency(pref?.wallet_currency) ? pref.wallet_currency : 'MGA';
  }

  const due = await env.DB.prepare(
    `SELECT id, base_currency, quote_currency, strategy, amount_micro, expires_at, source
     FROM ${tradesTable}
     WHERE user_id = ? AND expiry_status IN ('open', 'closing')
       AND expires_at IS NOT NULL AND expires_at <= ? AND is_internal = 0
     ORDER BY expires_at ASC LIMIT ?`,
  )
    .bind(input.userId, now, EXPIRY_BATCH)
    .all<DueRow>();
  const rows = due.results ?? [];
  if (rows.length === 0) return { closed: 0, cancelled: 0, pending: 0 };

  const snapshot = input.snapshot === undefined ? await getFxSnapshot() : input.snapshot;
  if (!snapshot) return { closed: 0, cancelled: 0, pending: rows.length };

  let closed = 0;
  let cancelled = 0;
  let pending = 0;

  for (const row of rows) {
    const baseRaw = row.base_currency ?? '';
    const quoteRaw = row.quote_currency ?? 'MGA';
    if (!baseRaw || !quoteRaw) {
      await env.DB.prepare(
        `UPDATE ${tradesTable} SET expiry_status = 'cancelled', closed_at = ?, expires_at = ? WHERE id = ?`,
      )
        .bind(now, row.expires_at, row.id)
        .run();
      cancelled++;
      continue;
    }
    const base = baseRaw as AnyCurrency;
    const quote = quoteRaw as AnyCurrency;
    const source = normalizeTradeSource(row.source);

    // Atomic claim + lease: only one request closes this position at a time.
    const claim = await env.DB.prepare(
      `UPDATE ${tradesTable}
       SET expiry_status = 'closing', expires_at = ?
       WHERE id = ? AND user_id = ?
         AND expiry_status IN ('open', 'closing')
         AND expires_at IS NOT NULL AND expires_at <= ?`,
    )
      .bind(now + EXPIRY_LEASE_SEC, row.id, input.userId, now)
      .run();
    if (!claim.meta?.changes) continue;

    const holding = await env.DB.prepare(
      `SELECT amount_micro FROM ${holdingsTable} WHERE user_id = ? AND currency = ? LIMIT 1`,
    )
      .bind(input.userId, base)
      .first<{ amount_micro: number }>();
    const available = Math.max(0, Number(holding?.amount_micro ?? 0));
    const sellMicro = Math.min(Number(row.amount_micro), available);

    if (sellMicro < MIN_BASE_MICRO) {
      await env.DB.prepare(
        `UPDATE ${tradesTable} SET expiry_status = 'cancelled', closed_at = ?, expires_at = ? WHERE id = ?`,
      )
        .bind(now, row.expires_at, row.id)
        .run();
      cancelled++;
      continue;
    }

    const outcome = await executeSpotTrade({
      userId: input.userId,
      demoMode: input.demoMode,
      base,
      quote,
      side: 'sell',
      strategy: row.strategy === 'margin' ? 'margin' : 'spot',
      baseMicro: BigInt(sellMicro),
      snapshot,
      now,
      source,
      internal: true,
    });

    if (outcome.ok) {
      // Timed positions close unattended: sweep the sale proceeds into the
      // user's wallet currency so the money becomes available cash there
      // instead of staying stuck in the pair's quote currency.
      if (quote !== settleCurrency && outcome.trade.quoteAmountMicro > 0) {
        await executeSpotTrade({
          userId: input.userId,
          demoMode: input.demoMode,
          base: quote,
          quote: settleCurrency,
          side: 'sell',
          baseMicro: BigInt(outcome.trade.quoteAmountMicro),
          snapshot,
          now,
          minBaseMicro: 1,
          minTotalMga: 1,
          silent: true,
          source,
          internal: true,
        });
      }
      await env.DB.prepare(
        `UPDATE ${tradesTable}
         SET expiry_status = 'closed', closed_at = ?, close_trade_id = ?, close_rate_micro = ?, expires_at = ?
         WHERE id = ? AND user_id = ?`,
      )
        .bind(
          now,
          outcome.trade.id,
          Math.round(outcome.trade.rate * 1_000_000),
          row.expires_at,
          row.id,
          input.userId,
        )
        .run();
      closed++;
    } else if (outcome.status === 502) {
      // Price temporarily unavailable: release the lease and retry in a minute.
      await env.DB.prepare(
        `UPDATE ${tradesTable} SET expiry_status = 'open', expires_at = ? WHERE id = ? AND user_id = ?`,
      )
        .bind(now + EXPIRY_RETRY_SEC, row.id, input.userId)
        .run();
      pending++;
    } else {
      // Too small or balance already gone: close it out, never retry forever.
      await env.DB.prepare(
        `UPDATE ${tradesTable} SET expiry_status = 'cancelled', closed_at = ?, expires_at = ? WHERE id = ? AND user_id = ?`,
      )
        .bind(now, row.expires_at, row.id, input.userId)
        .run();
      cancelled++;
    }
  }

  return { closed, cancelled, pending };
}
