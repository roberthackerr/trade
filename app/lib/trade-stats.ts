import { env } from 'cloudflare:workers';

const MICRO = BigInt(1_000_000);

export type SpotTradeRow = {
  id: string;
  currency: string;
  side: 'buy' | 'sell';
  amount_micro: number;
  quote_amount_micro: number | null;
  total_mga: number;
  base_currency: string | null;
  quote_currency: string | null;
  is_internal: number;
};

export type LeverageRow = {
  id: string;
  base_currency: string;
  quote_currency: string;
  side: string | null;
  amount_micro: number;
  notional_micro: number;
  margin_micro: number;
  entry_total_mga: number;
  status: string;
  close_rate_micro: number | null;
};

export type UserTradeStats = {
  /**
   * Bot-only realized net P&L over closed bot spot positions and closed/liquidated
   * bot margin positions (MGA). Manual orders and internal conversion legs are
   * excluded from the trade count; bot funding/settlement legs are replayed only
   * to keep the bot cost basis coherent.
   */
  realizedPnlMga: number;
  /** Bot main executions: bot spot buys + bot margin positions. */
  tradesCount: number;
  spotTradesCount: number;
  leverageTradesCount: number;
  /** Bot margin positions still open (no realized P&L yet). */
  openPositions: number;
  demo: boolean;
  /** Indicates that these figures only include bot-attributed executions. */
  botOnly: true;
};

type Basis = { qtyMicro: bigint; costMga: number };

function addBasis(map: Map<string, Basis>, code: string, qtyMicro: bigint, costMga: number) {
  if (qtyMicro <= BigInt(0) || !(costMga > 0)) return;
  const current = map.get(code) ?? { qtyMicro: BigInt(0), costMga: 0 };
  current.qtyMicro += qtyMicro;
  current.costMga += costMga;
  map.set(code, current);
}

/** Remove `qtyMicro` from the weighted-average basis and return the cost removed. */
function removeBasis(
  map: Map<string, Basis>,
  code: string,
  qtyMicro: bigint,
): { matchedQty: bigint; costMga: number } {
  const current = map.get(code);
  if (!current || current.qtyMicro <= BigInt(0) || qtyMicro <= BigInt(0)) {
    return { matchedQty: BigInt(0), costMga: 0 };
  }
  const removed = qtyMicro < current.qtyMicro ? qtyMicro : current.qtyMicro;
  const costMga = current.costMga * (Number(removed) / Number(current.qtyMicro));
  current.costMga -= costMga;
  current.qtyMicro -= removed;
  if (current.qtyMicro <= BigInt(0)) {
    current.qtyMicro = BigInt(0);
    current.costMga = 0;
  }
  map.set(code, current);
  return { matchedQty: removed, costMga };
}

function ceilDiv(value: bigint, divisor: bigint): bigint {
  return (value + divisor - BigInt(1)) / divisor;
}

/**
 * Replays the user's bot-attributed ledger in chronological order to compute
 * realized P&L and trade count for the active portfolio (real wallet or demo).
 * Manual orders (source = 'manual') are excluded entirely.
 *
 * Spot sells realize the difference between the MGA value of the proceeds and
 * the weighted-average MGA cost basis of the base currency sold. Closed or
 * liquidated margin positions realize their quoted P&L converted at their
 * entry MGA valuation, with losses capped at the posted margin (settlement
 * never credits below zero).
 *
 * Closing sells and funding/settlement conversions carry source = 'bot' and
 * is_internal = 1 so the P&L replay stays coherent, while the public trade
 * count only includes main bot executions (is_internal = 0).
 */
/**
 * Pure P&L replay shared by the per-user stats endpoint and the public
 * leaderboard. Rows must already be filtered to source = 'bot' and sorted
 * chronologically.
 */
export function computeUserTradeStats(
  spotRows: SpotTradeRow[],
  leverageRows: LeverageRow[],
  demo: boolean,
): UserTradeStats {
  const basis = new Map<string, Basis>();
  let realizedPnlMga = 0;

  for (const row of spotRows) {
    const baseCode = row.base_currency ?? row.currency;
    const quoteCode = row.quote_currency ?? 'MGA';
    const baseQty = BigInt(Math.max(0, Math.round(row.amount_micro)));
    const quoteQty =
      typeof row.quote_amount_micro === 'number'
        ? BigInt(Math.max(0, Math.round(row.quote_amount_micro)))
        : quoteCode === 'MGA'
          ? BigInt(Math.max(0, Math.round(row.total_mga))) * MICRO
          : BigInt(0);
    if (!(row.total_mga > 0) || baseQty <= BigInt(0)) continue;

    if (row.side === 'buy') {
      addBasis(basis, baseCode, baseQty, row.total_mga);
      if (quoteCode !== 'MGA') removeBasis(basis, quoteCode, quoteQty);
    } else {
      const removed = removeBasis(basis, baseCode, baseQty);
      if (removed.matchedQty > BigInt(0)) {
        // Only count the share of proceeds backed by an existing cost basis,
        // so deposited/legacy holdings never appear as pure profit.
        const proceedsMga =
          row.total_mga * (Number(removed.matchedQty) / Number(baseQty));
        realizedPnlMga += proceedsMga - removed.costMga;
      }
      if (quoteCode !== 'MGA') addBasis(basis, quoteCode, quoteQty, row.total_mga);
    }
  }

  let openPositions = 0;
  for (const row of leverageRows) {
    if (row.status === 'open' || row.status === 'closing') {
      openPositions++;
      continue;
    }
    if (row.status !== 'closed' && row.status !== 'liquidated') continue;
    if (
      typeof row.close_rate_micro !== 'number' ||
      !(row.close_rate_micro > 0) ||
      !(row.amount_micro > 0) ||
      !(row.notional_micro > 0) ||
      !(row.margin_micro > 0)
    ) {
      continue;
    }
    const quoteCode = row.quote_currency || 'MGA';
    const side = row.side === 'short' ? 'short' : 'long';
    const amount = BigInt(Math.round(row.amount_micro));
    const rate = BigInt(Math.round(row.close_rate_micro));
    let exitQuoteMicro =
      side === 'short'
        ? ceilDiv(amount * rate, MICRO)
        : (amount * rate) / MICRO;
    if (quoteCode === 'MGA') {
      exitQuoteMicro =
        side === 'short'
          ? ceilDiv(exitQuoteMicro, MICRO) * MICRO
          : (exitQuoteMicro / MICRO) * MICRO;
    }
    const notional = BigInt(Math.round(row.notional_micro));
    const margin = BigInt(Math.round(row.margin_micro));
    let pnlQuoteMicro =
      side === 'short' ? notional - exitQuoteMicro : exitQuoteMicro - notional;
    // Settlement credits max(margin + P&L, 0), so a liquidation loss is capped at margin.
    if (pnlQuoteMicro < -margin) pnlQuoteMicro = -margin;
    const notionalQuote = Number(notional) / 1_000_000;
    if (notionalQuote > 0 && row.entry_total_mga > 0) {
      const rateMgaPerQuote = row.entry_total_mga / notionalQuote;
      realizedPnlMga += (Number(pnlQuoteMicro) / 1_000_000) * rateMgaPerQuote;
    }
  }

  const spotMainCount = spotRows.filter((row) => !row.is_internal).length;

  return {
    realizedPnlMga,
    tradesCount: spotMainCount + leverageRows.length,
    spotTradesCount: spotMainCount,
    leverageTradesCount: leverageRows.length,
    openPositions,
    demo,
    botOnly: true,
  };
}

export async function getUserTradeStats(
  userId: string,
  demo: boolean,
): Promise<UserTradeStats> {
  const tradesTable = demo ? 'demo_trades' : 'wallet_trades';
  const [spotRes, leverageRes] = await Promise.all([
    env.DB.prepare(
      `SELECT id, currency, side, amount_micro, quote_amount_micro, total_mga,
              base_currency, quote_currency, is_internal
       FROM ${tradesTable}
       WHERE user_id = ? AND source = 'bot'
       ORDER BY created_at ASC, rowid ASC`,
    )
      .bind(userId)
      .all<SpotTradeRow>(),
    env.DB.prepare(
      `SELECT id, base_currency, quote_currency, side, amount_micro,
              notional_micro, margin_micro, entry_total_mga, status,
              close_rate_micro
       FROM wallet_leverage_positions
       WHERE user_id = ? AND demo = ? AND source = 'bot'
       ORDER BY opened_at ASC, rowid ASC`,
    )
      .bind(userId, demo ? 1 : 0)
      .all<LeverageRow>(),
  ]);
  return computeUserTradeStats(spotRes.results ?? [], leverageRes.results ?? [], demo);
}
