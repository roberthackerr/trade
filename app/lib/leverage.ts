import { env } from 'cloudflare:workers';
import {
  ceilDiv,
  executeSpotTrade,
  type FxSnapshot,
} from './trade-exec';
import {
  notifyUser,
  userWalletCurrency,
  convertToWalletCurrency,
  formatMoneyUnits,
} from './notifications';
import { pairRate, type AnyCurrency } from './pairs';
import { normalizeTradeSource, type TradeSource, type TradeStrategy } from './site-shared';

const MICRO = BigInt(1_000_000);

export type LeverageSide = 'long' | 'short';

export interface LeveragePositionView {
  id: string;
  base: AnyCurrency;
  quote: AnyCurrency;
  strategy: TradeStrategy;
  side: LeverageSide;
  amountMicro: number;
  amount: number;
  entryRate: number;
  notionalQuote: number;
  marginQuote: number;
  leverage: number;
  totalMga: number;
  openedAt: number;
  expiresAt: number | null;
  status: 'open' | 'closed' | 'liquidated' | 'cancelled';
  closedAt: number | null;
  closeRate: number | null;
  closeReason: string | null;
}

interface PositionRow {
  id: string;
  user_id: string;
  demo: number;
  base_currency: string;
  quote_currency: string;
  strategy?: string | null;
  side?: string | null;
  amount_micro: number;
  entry_rate_micro: number;
  notional_micro: number;
  margin_micro: number;
  leverage: number;
  entry_total_mga: number;
  status: string;
  opened_at: number;
  expires_at: number | null;
  closed_at: number | null;
  close_rate_micro: number | null;
  close_reason: string | null;
  source?: string | null;
}

function rowToView(row: PositionRow): LeveragePositionView {
  const status =
    row.status === 'closed' || row.status === 'liquidated' || row.status === 'cancelled'
      ? row.status
      : 'open';
  return {
    id: row.id,
    base: row.base_currency as AnyCurrency,
    quote: row.quote_currency as AnyCurrency,
    // Leveraged positions are always Margin positions.
    strategy: 'margin',
    side: row.side === 'short' ? 'short' : 'long',
    amountMicro: row.amount_micro,
    amount: row.amount_micro / 1_000_000,
    entryRate: row.entry_rate_micro / 1_000_000,
    notionalQuote: row.notional_micro / 1_000_000,
    marginQuote: row.margin_micro / 1_000_000,
    leverage: row.leverage,
    totalMga: row.entry_total_mga,
    openedAt: row.opened_at,
    expiresAt: row.expires_at,
    status,
    closedAt: row.closed_at,
    closeRate:
      typeof row.close_rate_micro === 'number' ? row.close_rate_micro / 1_000_000 : null,
    closeReason: row.close_reason,
  };
}

const POSITION_COLUMNS = `id, user_id, demo, base_currency, quote_currency,
  strategy, side, amount_micro, entry_rate_micro, notional_micro, margin_micro, leverage,
  entry_total_mga, status, opened_at, expires_at, closed_at,
  close_rate_micro, close_reason, source`;

export async function getLeveragePositions(
  userId: string,
  demo: boolean,
  limit = 50,
): Promise<LeveragePositionView[]> {
  const rows = await env.DB.prepare(
    `SELECT ${POSITION_COLUMNS}
     FROM wallet_leverage_positions
     WHERE user_id = ? AND demo = ?
     ORDER BY CASE WHEN status = 'open' THEN 0 ELSE 1 END, opened_at DESC
     LIMIT ?`,
  )
    .bind(userId, demo ? 1 : 0, limit)
    .all<PositionRow>();
  return (rows.results ?? []).map(rowToView);
}

export type OpenLeverageOutcome =
  | { ok: true; position: LeveragePositionView }
  | { ok: false; status: number; error: string };

/** Debit the margin and create an open leveraged Long or Short position atomically. */
export async function openLeveragePosition(input: {
  userId: string;
  demo: boolean;
  base: AnyCurrency;
  quote: AnyCurrency;
  strategy?: TradeStrategy;
  side?: LeverageSide;
  baseMicro: bigint;
  entryRateMicro: number;
  notionalQuoteMicro: bigint;
  marginQuoteMicro: bigint;
  leverage: number;
  totalMga: number;
  now: number;
  expiresAt?: number | null;
  /** Who opened this margin position: manual user order (default) or automated bot. */
  source?: TradeSource;
}): Promise<OpenLeverageOutcome> {
  const { userId, demo, base, quote, baseMicro, now } = input;
  if (!(input.leverage >= 2)) {
    return { ok: false, status: 400, error: 'Levier invalide.' };
  }
  if (
    baseMicro <= BigInt(0) ||
    input.notionalQuoteMicro <= BigInt(0) ||
    input.marginQuoteMicro <= BigInt(0)
  ) {
    return { ok: false, status: 400, error: 'Montant trop petit pour cet ordre.' };
  }
  if (!(input.entryRateMicro > 0)) {
    return { ok: false, status: 502, error: 'Cours indisponible, réessayez dans un instant.' };
  }
  const accountsTable = demo ? 'demo_accounts' : 'wallet_accounts';
  const holdingsTable = demo ? 'demo_holdings' : 'wallet_holdings';
  const id = crypto.randomUUID();

  const debitStatement =
    quote === 'MGA'
      ? (() => {
          const marginUnits = Number(input.marginQuoteMicro / MICRO);
          return env.DB.prepare(
            `UPDATE ${accountsTable} SET balance = balance - ?, updated_at = ? WHERE user_id = ? AND balance >= ?`,
          ).bind(marginUnits, now, userId, marginUnits);
        })()
      : env.DB.prepare(
          `UPDATE ${holdingsTable} SET amount_micro = amount_micro - ?, updated_at = ? WHERE user_id = ? AND currency = ? AND amount_micro >= ?`,
        ).bind(
          Number(input.marginQuoteMicro),
          now,
          userId,
          quote,
          Number(input.marginQuoteMicro),
        );

  const strategy: TradeStrategy = 'margin';
  const side: LeverageSide = input.side === 'short' ? 'short' : 'long';
  const source: TradeSource = input.source === 'bot' ? 'bot' : 'manual';
  const insertStatement = env.DB.prepare(
    `INSERT INTO wallet_leverage_positions
       (id, user_id, demo, base_currency, quote_currency, strategy, side, amount_micro,
        entry_rate_micro, notional_micro, margin_micro, leverage,
        entry_total_mga, status, opened_at, expires_at, updated_at, source)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ? WHERE changes() = 1`,
  ).bind(
    id,
    userId,
    demo ? 1 : 0,
    base,
    quote,
    strategy,
    side,
    Number(baseMicro),
    input.entryRateMicro,
    Number(input.notionalQuoteMicro),
    Number(input.marginQuoteMicro),
    input.leverage,
    input.totalMga,
    now,
    input.expiresAt ?? null,
    now,
    source,
  );

  const results = await env.DB.batch([debitStatement, insertStatement]);
  if (!results[0]?.meta?.changes || !results[1]?.meta?.changes) {
    return {
      ok: false,
      status: 409,
      error: `Solde ${quote} insuffisant pour la marge.`,
    };
  }
  return {
    ok: true,
    position: {
      id,
      base,
      quote,
      strategy,
      side,
      amountMicro: Number(baseMicro),
      amount: Number(baseMicro) / 1_000_000,
      entryRate: input.entryRateMicro / 1_000_000,
      notionalQuote: Number(input.notionalQuoteMicro) / 1_000_000,
      marginQuote: Number(input.marginQuoteMicro) / 1_000_000,
      leverage: input.leverage,
      totalMga: input.totalMga,
      openedAt: now,
      expiresAt: input.expiresAt ?? null,
      status: 'open',
      closedAt: null,
      closeRate: null,
      closeReason: null,
    },
  };
}

export type CloseLeverageOutcome =
  | {
      ok: true;
      trade: {
        id: string;
        base: AnyCurrency;
        quote: AnyCurrency;
        side: 'buy' | 'sell';
        positionSide: LeverageSide;
        amount: number;
        quoteAmount: number;
        rate: number;
        totalMga: number;
        createdAt: number;
        leverage: number;
        marginAmount: number;
        notionalAmount: number;
        creditedQuoteMicro: number;
        closeReason: string;
        liquidated: boolean;
        source: TradeSource;
      };
    }
  | { ok: false; status: number; error: string };

/** Close an open leveraged position (Long sells at bid, Short buys back at ask) and credit margin +/- P&L. */
export async function closeLeveragePosition(input: {
  userId: string;
  demo: boolean;
  positionId: string;
  snapshot: FxSnapshot | null;
  now: number;
  reason?: string;
}): Promise<CloseLeverageOutcome> {
  const row = await env.DB.prepare(
    `SELECT ${POSITION_COLUMNS}
     FROM wallet_leverage_positions
     WHERE id = ? AND user_id = ? AND demo = ? LIMIT 1`,
  )
    .bind(input.positionId, input.userId, input.demo ? 1 : 0)
    .first<PositionRow>();
  if (!row) {
    return { ok: false, status: 404, error: 'Position à levier introuvable.' };
  }
  if (row.status !== 'open') {
    return { ok: false, status: 409, error: 'Cette position est déjà clôturée.' };
  }
  const reason = input.reason ?? 'manual';
  // Margin positions are locked for their whole timed run: users cannot
  // cancel them early, only automatic expiry or liquidation can close them.
  if (reason === 'manual' && row.expires_at !== null) {
    return {
      ok: false,
      status: 409,
      error: 'Position Margin verrouillée : attendez la fin du chrono.',
    };
  }
  if (!input.snapshot) {
    return { ok: false, status: 502, error: 'Cours indisponible, réessayez dans un instant.' };
  }
  const base = row.base_currency as AnyCurrency;
  const quote = row.quote_currency as AnyCurrency;
  const source: TradeSource = normalizeTradeSource(row.source);
  const positionSide: LeverageSide = row.side === 'short' ? 'short' : 'long';
  const pair = pairRate(input.snapshot.quotes, base, quote);
  const exitPrice = positionSide === 'short' ? pair?.ask ?? 0 : pair?.bid ?? 0;
  if (!pair || !(exitPrice > 0)) {
    return { ok: false, status: 502, error: 'Cours indisponible, réessayez dans un instant.' };
  }
  const rateMicro = Math.round(exitPrice * 1_000_000);
  if (!(rateMicro > 0)) {
    return { ok: false, status: 502, error: 'Cours indisponible, réessayez dans un instant.' };
  }

  // Long sells at bid; Short buys back at ask acceptably rounded up.
  let exitQuoteMicro: bigint;
  if (positionSide === 'short') {
    exitQuoteMicro = ceilDiv(BigInt(row.amount_micro) * BigInt(rateMicro), MICRO);
    if (quote === 'MGA') {
      exitQuoteMicro = ceilDiv(exitQuoteMicro, MICRO) * MICRO;
    }
  } else {
    exitQuoteMicro = (BigInt(row.amount_micro) * BigInt(rateMicro)) / MICRO;
    if (quote === 'MGA') {
      exitQuoteMicro = (exitQuoteMicro / MICRO) * MICRO;
    }
  }
  const pnlQuoteMicro =
    positionSide === 'short'
      ? BigInt(row.notional_micro) - exitQuoteMicro
      : exitQuoteMicro - BigInt(row.notional_micro);
  const rawEquityMicro = BigInt(row.margin_micro) + pnlQuoteMicro;
  const settleMicro = rawEquityMicro > BigInt(0) ? rawEquityMicro : BigInt(0);
  // A stop-out triggered by the maintenance threshold keeps the remaining
  // margin but is still recorded as a liquidation (not a voluntary close).
  const liquidated = reason === 'liquidation' || settleMicro <= BigInt(0);
  const finalStatus = liquidated ? 'liquidated' : 'closed';

  const accountsTable = input.demo ? 'demo_accounts' : 'wallet_accounts';
  const holdingsTable = input.demo ? 'demo_holdings' : 'wallet_holdings';

  const claim = env.DB.prepare(
    `UPDATE wallet_leverage_positions
     SET status = ?, closed_at = ?, close_rate_micro = ?, close_reason = ?, updated_at = ?
     WHERE id = ? AND user_id = ? AND demo = ? AND status = 'open'`,
  ).bind(
    finalStatus,
    input.now,
    rateMicro,
    reason,
    input.now,
    row.id,
    input.userId,
    input.demo ? 1 : 0,
  );

  const statements = [claim];
  if (settleMicro > BigInt(0)) {
    if (quote === 'MGA') {
      statements.push(
        env.DB.prepare(
          `INSERT INTO ${accountsTable} (user_id, balance, updated_at)
           SELECT ?, ?, ? WHERE changes() = 1
           ON CONFLICT(user_id) DO UPDATE SET
             balance = ${accountsTable}.balance + excluded.balance,
             updated_at = excluded.updated_at`,
        ).bind(input.userId, Number(settleMicro / MICRO), input.now),
      );
    } else {
      statements.push(
        env.DB.prepare(
          `INSERT INTO ${holdingsTable} (user_id, currency, amount_micro, updated_at)
           SELECT ?, ?, ?, ? WHERE changes() = 1
           ON CONFLICT(user_id, currency) DO UPDATE SET
             amount_micro = ${holdingsTable}.amount_micro + excluded.amount_micro,
             updated_at = excluded.updated_at`,
        ).bind(input.userId, quote, Number(settleMicro), input.now),
      );
    }
  }

  const results = await env.DB.batch(statements);
  if (!results[0]?.meta?.changes) {
    return { ok: false, status: 409, error: 'Cette position est déjà clôturée.' };
  }

  if (!input.demo) {
    const pnlPct =
      row.margin_micro > 0
        ? Number((pnlQuoteMicro * BigInt(10_000)) / BigInt(row.margin_micro)) / 100
        : 0;
    const gain = pnlQuoteMicro > BigInt(0);
    const pnlUnits = Number(pnlQuoteMicro) / 1_000_000;
    // Show the gain/loss in the user's own wallet currency, not always USD.
    const walletCurrency = await userWalletCurrency(input.userId);
    const converted = convertToWalletCurrency(
      pnlUnits,
      quote,
      walletCurrency,
      input.snapshot.quotes,
    );
    await notifyUser({
      userId: input.userId,
      type: gain ? 'gain' : 'loss',
      title: liquidated ? 'Position liquidée' : gain ? 'Gain levier réalisé' : 'Perte levier réalisée',
      body: `${base}/${quote} · ${positionSide === 'short' ? 'Short' : 'Long'} ${row.leverage}x · ${gain ? '+' : '−'}${formatMoneyUnits(Math.abs(converted.amount), converted.currency)} ${converted.currency} (${gain ? '+' : ''}${pnlPct.toFixed(2)} %)`,
      amountMicro: Math.round(converted.amount * 1_000_000),
      currency: converted.currency,
      link: '/wallet/history',
    });
  }

  const quoteRateMga =
    quote === 'MGA' ? 1 : input.snapshot.quotes[quote]?.rateMga ?? 0;
  const totalMga =
    quote === 'MGA'
      ? Number(settleMicro / MICRO)
      : Math.max(1, Math.ceil((Number(settleMicro) / 1_000_000) * quoteRateMga));

  return {
    ok: true,
    trade: {
      id: row.id,
      base,
      quote,
      side: positionSide === 'short' ? 'buy' : 'sell',
      positionSide,
      amount: row.amount_micro / 1_000_000,
      quoteAmount: Number(settleMicro) / 1_000_000,
      rate: rateMicro / 1_000_000,
      totalMga,
      createdAt: input.now,
      leverage: row.leverage,
      marginAmount: row.margin_micro / 1_000_000,
      notionalAmount: row.notional_micro / 1_000_000,
      creditedQuoteMicro: Number(settleMicro),
      closeReason: reason,
      liquidated,
      source,
    },
  };
}

export interface LeverageExpiryResult {
  closed: number;
  liquidated: number;
  pending: number;
}

/** Maintenance threshold: auto-close once 90% of the margin is lost. */
const LIQUIDATION_LOSS_RATIO_NUM = 9;
const LIQUIDATION_LOSS_RATIO_DEN = 10;

/**
 * Lazy, idempotent processing of open leveraged positions: closes expired
 * positions and liquidates positions whose loss reaches 90% of their margin.
 * Also sweeps the credited quote into the user's wallet currency when needed.
 */
export async function processDueLeveragePositions(input: {
  userId: string;
  demo: boolean;
  now?: number;
  snapshot?: FxSnapshot | null;
  settleCurrency?: AnyCurrency;
}): Promise<LeverageExpiryResult> {
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const rows = await env.DB.prepare(
    `SELECT ${POSITION_COLUMNS}
     FROM wallet_leverage_positions
     WHERE user_id = ? AND demo = ? AND status = 'open'
     ORDER BY opened_at ASC`,
  )
    .bind(input.userId, input.demo ? 1 : 0)
    .all<PositionRow>();
  const openRows = rows.results ?? [];
  if (openRows.length === 0) return { closed: 0, liquidated: 0, pending: 0 };

  const snapshot = input.snapshot === undefined ? await getSnapshotSafe() : input.snapshot;
  if (!snapshot) return { closed: 0, liquidated: 0, pending: openRows.length };

  let closed = 0;
  let liquidated = 0;
  let processed = 0;

  for (const row of openRows) {
    const expired = !!row.expires_at && row.expires_at <= now;
    let shouldLiquidate = false;
    if (!expired) {
      const base = row.base_currency as AnyCurrency;
      const quote = row.quote_currency as AnyCurrency;
      const positionSide: LeverageSide = row.side === 'short' ? 'short' : 'long';
      const pair = pairRate(snapshot.quotes, base, quote);
      const exitPrice = positionSide === 'short' ? pair?.ask ?? 0 : pair?.bid ?? 0;
      if (!pair || !(exitPrice > 0)) continue;
      const rateMicro = Math.round(exitPrice * 1_000_000);
      if (!(rateMicro > 0)) continue;
      let exitQuoteMicro: bigint;
      if (positionSide === 'short') {
        exitQuoteMicro = ceilDiv(BigInt(row.amount_micro) * BigInt(rateMicro), MICRO);
        if (quote === 'MGA') exitQuoteMicro = ceilDiv(exitQuoteMicro, MICRO) * MICRO;
      } else {
        exitQuoteMicro = (BigInt(row.amount_micro) * BigInt(rateMicro)) / MICRO;
        if (quote === 'MGA') exitQuoteMicro = (exitQuoteMicro / MICRO) * MICRO;
      }
      const pnlQuoteMicro =
        positionSide === 'short'
          ? BigInt(row.notional_micro) - exitQuoteMicro
          : exitQuoteMicro - BigInt(row.notional_micro);
      const lossLimitMicro =
        (BigInt(row.margin_micro) * BigInt(LIQUIDATION_LOSS_RATIO_NUM)) /
        BigInt(LIQUIDATION_LOSS_RATIO_DEN);
      shouldLiquidate = pnlQuoteMicro <= -lossLimitMicro;
    }
    if (!expired && !shouldLiquidate) continue;

    const result = await closeLeveragePosition({
      userId: input.userId,
      demo: input.demo,
      positionId: row.id,
      snapshot,
      now,
      reason: expired ? 'expiry' : 'liquidation',
    });
    if (!result.ok) continue;
    processed++;
    if (result.trade.liquidated) liquidated++;
    else closed++;

    // Sweep settlement into the wallet currency (same logic as spot expiry).
    if (
      input.settleCurrency &&
      row.quote_currency !== input.settleCurrency &&
      result.trade.creditedQuoteMicro > 0
    ) {
      await executeSpotTrade({
        userId: input.userId,
        demoMode: input.demo,
        base: row.quote_currency as AnyCurrency,
        quote: input.settleCurrency,
        side: 'sell',
        baseMicro: BigInt(result.trade.creditedQuoteMicro),
        snapshot,
        now,
        minBaseMicro: 1,
        minTotalMga: 1,
        silent: true,
        source: result.trade.source,
        internal: true,
      });
    }
  }

  return { closed, liquidated, pending: openRows.length - processed };
}

async function getSnapshotSafe(): Promise<FxSnapshot | null> {
  try {
    const { getFxSnapshot } = await import('./fx-server');
    return await getFxSnapshot();
  } catch {
    return null;
  }
}

/** Quote-price helper shared by callers that need the same rounding. */
export function leverageMarginQuoteMicro(
  baseMicro: bigint,
  rateMicro: number,
  leverage: number,
  quote: AnyCurrency,
): { notionalMicro: bigint; marginMicro: bigint } {
  let notionalMicro = ceilDiv(baseMicro * BigInt(rateMicro), MICRO);
  if (quote === 'MGA') notionalMicro = ceilDiv(notionalMicro, MICRO) * MICRO;
  let marginMicro = ceilDiv(notionalMicro, BigInt(Math.max(1, Math.floor(leverage))));
  if (quote === 'MGA') marginMicro = ceilDiv(marginMicro, MICRO) * MICRO;
  return { notionalMicro, marginMicro };
}
