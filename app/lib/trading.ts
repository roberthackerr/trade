import { env } from 'cloudflare:workers';
import type { CurrencyCode } from './fx';
import type { AnyCurrency } from './pairs';
import type { TradeStrategy } from './site-shared';

export interface HoldingView {
  currency: AnyCurrency;
  amountMicro: number;
  /** Foreign amount as a plain number (amountMicro / 1e6). */
  amount: number;
  /** Volume-weighted average buy rate in MGA per foreign unit, if known. */
  avgRateMga: number | null;
}

export interface TradeView {
  id: string;
  /** Base currency of the traded pair. */
  base: AnyCurrency;
  /** Quote currency of the traded pair. */
  quote: AnyCurrency;
  /** Trading strategy ('spot' 1x cash or 'margin' leveraged). */
  strategy: TradeStrategy;
  side: 'buy' | 'sell';
  /** Amount of base currency exchanged. */
  amountMicro: number;
  amount: number;
  /** Amount of quote currency paid (buy) or received (sell). */
  quoteAmountMicro: number;
  quoteAmount: number;
  /** Price in quote currency per 1 base unit. */
  rate: number;
  /** MGA value of the quote leg at execution time. */
  totalMga: number;
  createdAt: number;
  /** Unix seconds when a timed position auto-closes (null = no expiry). */
  expiresAt: number | null;
  /** Timed position lifecycle: open | closed | cancelled | null. */
  expiryStatus: 'open' | 'closed' | 'cancelled' | null;
  closedAt: number | null;
  closeRate: number | null;
}

interface HoldingRow {
  currency: CurrencyCode;
  amount_micro: number;
}

interface TradeRow {
  id: string;
  currency: CurrencyCode;
  side: 'buy' | 'sell';
  strategy?: string | null;
  amount_micro: number;
  rate_micro: number;
  total_mga: number;
  base_currency: string | null;
  quote_currency: string | null;
  quote_amount_micro: number | null;
  created_at: number;
  expires_at: number | null;
  expiry_status: string | null;
  closed_at: number | null;
  close_rate_micro: number | null;
}

function quoteMicroOf(row: TradeRow): number {
  if (typeof row.quote_amount_micro === 'number') return row.quote_amount_micro;
  // Legacy rows only traded against MGA.
  return row.total_mga * 1_000_000;
}

export async function getRecentTrades(userId: string, limit = 50): Promise<TradeView[]> {
  const rows = await env.DB.prepare(
    `SELECT id, currency, side, strategy, amount_micro, rate_micro, total_mga,
            base_currency, quote_currency, quote_amount_micro, created_at,
            expires_at, expiry_status, closed_at, close_rate_micro
     FROM wallet_trades WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
  ).bind(userId, limit).all<TradeRow>();
  return (rows.results ?? []).map((r) => {
    const base = (r.base_currency as AnyCurrency | null) ?? r.currency;
    const quote = (r.quote_currency as AnyCurrency | null) ?? 'MGA';
    const quoteAmountMicro = quoteMicroOf(r);
    return {
      id: r.id,
      base,
      quote,
      strategy: r.strategy === 'margin' ? 'margin' : 'spot',
      side: r.side,
      amountMicro: r.amount_micro,
      amount: r.amount_micro / 1_000_000,
      quoteAmountMicro,
      quoteAmount: quoteAmountMicro / 1_000_000,
      rate: r.rate_micro / 1_000_000,
      totalMga: r.total_mga,
      createdAt: r.created_at,
      expiresAt: r.expires_at ?? null,
      expiryStatus:
        r.expiry_status === 'open' ||
        r.expiry_status === 'closed' ||
        r.expiry_status === 'cancelled'
          ? r.expiry_status
          : null,
      closedAt: r.closed_at ?? null,
      closeRate:
        typeof r.close_rate_micro === 'number' ? r.close_rate_micro / 1_000_000 : null,
    };
  });
}

interface Basis {
  qtyMicro: number;
  basisMga: number;
}

function addBasis(map: Map<string, Basis>, code: string, qtyMicro: number, costMga: number) {
  const current = map.get(code) ?? { qtyMicro: 0, basisMga: 0 };
  current.qtyMicro += qtyMicro;
  current.basisMga += costMga;
  map.set(code, current);
}

function removeBasis(map: Map<string, Basis>, code: string, qtyMicro: number) {
  const current = map.get(code);
  if (!current || current.qtyMicro <= 0 || qtyMicro <= 0) return;
  const removed = Math.min(qtyMicro, current.qtyMicro);
  current.basisMga -= current.basisMga * (removed / current.qtyMicro);
  current.qtyMicro -= removed;
  if (current.qtyMicro <= 0) {
    current.qtyMicro = 0;
    current.basisMga = 0;
  }
  map.set(code, current);
}

/**
 * Current balances for every currency the user holds, in plain units.
 * MGA is an integer ariary balance; foreign currencies are micro-unit
 * holdings.
 */
export async function getBalances(userId: string): Promise<Record<string, number>> {
  const [account, holdings] = await Promise.all([
    env.DB.prepare('SELECT balance FROM wallet_accounts WHERE user_id = ?')
      .bind(userId)
      .first<{ balance: number }>(),
    env.DB.prepare(
      'SELECT currency, amount_micro FROM wallet_holdings WHERE user_id = ? AND amount_micro > 0',
    )
      .bind(userId)
      .all<HoldingRow>(),
  ]);
  const balances: Record<string, number> = {};
  if (account) balances.MGA = account.balance;
  for (const row of holdings.results ?? []) {
    balances[row.currency] = row.amount_micro / 1_000_000;
  }
  return balances;
}

/**
 * Current foreign-currency holdings with their average buy rate, derived
 * from the trade blotter (buys add cost basis, sells remove it
 * proportionally — classic weighted-average cost accounting).
 *
 * A cross trade moves two currencies at once: the base leg adds/removes
 * base units and the quote leg removes/adds quote units. Both legs are
 * replayed so the average cost of each currency stays correct.
 */
export async function getHoldings(userId: string): Promise<HoldingView[]> {
  const [holdingsRes, tradesRes] = await Promise.all([
    env.DB.prepare(
      'SELECT currency, amount_micro FROM wallet_holdings WHERE user_id = ? AND amount_micro > 0',
    ).bind(userId).all<HoldingRow>(),
    env.DB.prepare(
      `SELECT id, currency, side, amount_micro, rate_micro, total_mga,
              base_currency, quote_currency, quote_amount_micro, created_at
       FROM wallet_trades WHERE user_id = ? ORDER BY created_at ASC, rowid ASC`,
    ).bind(userId).all<TradeRow>(),
  ]);

  const basis = new Map<string, Basis>();
  for (const trade of tradesRes.results ?? []) {
    const base = trade.base_currency ?? trade.currency;
    const quote = trade.quote_currency ?? 'MGA';
    const baseQty = trade.amount_micro;
    const quoteQty = quoteMicroOf(trade);

    if (trade.side === 'buy') {
      addBasis(basis, base, baseQty, trade.total_mga);
      if (quote !== 'MGA') removeBasis(basis, quote, quoteQty);
    } else {
      removeBasis(basis, base, baseQty);
      if (quote !== 'MGA') addBasis(basis, quote, quoteQty, trade.total_mga);
    }
  }

  return (holdingsRes.results ?? []).map((row) => {
    const b = basis.get(row.currency);
    const avgRateMga =
      b && b.qtyMicro > 0 ? b.basisMga / (b.qtyMicro / 1_000_000) : null;
    return {
      currency: row.currency,
      amountMicro: row.amount_micro,
      amount: row.amount_micro / 1_000_000,
      avgRateMga,
    };
  });
}

export async function getWalletBalanceMga(userId: string): Promise<number | null> {
  const row = await env.DB.prepare('SELECT balance FROM wallet_accounts WHERE user_id = ?')
    .bind(userId)
    .first<{ balance: number }>();
  return row?.balance ?? null;
}
