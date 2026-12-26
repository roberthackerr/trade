import { env } from 'cloudflare:workers';
import type { AnyCurrency } from './pairs';
import type { HoldingView, TradeView } from './trading';

export const DEMO_INITIAL_BALANCE_MGA = 10_000_000;

interface HoldingRow {
  currency: AnyCurrency;
  amount_micro: number;
}

interface DemoTradeRow {
  id: string;
  currency: AnyCurrency;
  side: 'buy' | 'sell';
  strategy?: string | null;
  amount_micro: number;
  rate_micro: number;
  total_mga: number;
  base_currency: AnyCurrency;
  quote_currency: AnyCurrency;
  quote_amount_micro: number;
  created_at: number;
  expires_at: number | null;
  expiry_status: string | null;
  closed_at: number | null;
  close_rate_micro: number | null;
}

/** Create the virtual account on first use, keeping any existing balance. */
export async function ensureDemoAccount(
  userId: string,
  now = Math.floor(Date.now() / 1000),
): Promise<number> {
  await env.DB.prepare(
    `INSERT INTO demo_accounts (user_id, balance, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO NOTHING`,
  )
    .bind(userId, DEMO_INITIAL_BALANCE_MGA, now)
    .run();
  const row = await env.DB.prepare(
    'SELECT balance FROM demo_accounts WHERE user_id = ? LIMIT 1',
  )
    .bind(userId)
    .first<{ balance: number }>();
  return row?.balance ?? DEMO_INITIAL_BALANCE_MGA;
}

export async function getDemoBalances(userId: string): Promise<Record<string, number>> {
  const balance = await ensureDemoAccount(userId);
  const rows = await env.DB.prepare(
    'SELECT currency, amount_micro FROM demo_holdings WHERE user_id = ? AND amount_micro > 0',
  )
    .bind(userId)
    .all<HoldingRow>();
  const balances: Record<string, number> = { MGA: balance };
  for (const row of rows.results ?? []) {
    balances[row.currency] = row.amount_micro / 1_000_000;
  }
  return balances;
}

export async function getDemoTrades(userId: string, limit = 50): Promise<TradeView[]> {
  const rows = await env.DB.prepare(
    `SELECT id, currency, side, strategy, amount_micro, rate_micro, total_mga,
            base_currency, quote_currency, quote_amount_micro, created_at,
            expires_at, expiry_status, closed_at, close_rate_micro
     FROM demo_trades WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
  )
    .bind(userId, limit)
    .all<DemoTradeRow>();
  return (rows.results ?? []).map((r) => ({
    id: r.id,
    base: r.base_currency,
    quote: r.quote_currency,
    strategy: r.strategy === 'margin' ? 'margin' : 'spot',
    side: r.side,
    amountMicro: r.amount_micro,
    amount: r.amount_micro / 1_000_000,
    quoteAmountMicro: r.quote_amount_micro,
    quoteAmount: r.quote_amount_micro / 1_000_000,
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
  }));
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

/** Demo holdings with weighted-average buy rate, mirroring the real wallet. */
export async function getDemoHoldings(userId: string): Promise<HoldingView[]> {
  await ensureDemoAccount(userId);
  const [holdingsRes, tradesRes] = await Promise.all([
    env.DB.prepare(
      'SELECT currency, amount_micro FROM demo_holdings WHERE user_id = ? AND amount_micro > 0',
    )
      .bind(userId)
      .all<HoldingRow>(),
    env.DB.prepare(
      `SELECT id, currency, side, amount_micro, rate_micro, total_mga,
              base_currency, quote_currency, quote_amount_micro, created_at
       FROM demo_trades WHERE user_id = ? ORDER BY created_at ASC, rowid ASC`,
    )
      .bind(userId)
      .all<DemoTradeRow>(),
  ]);

  const basis = new Map<string, Basis>();
  for (const trade of tradesRes.results ?? []) {
    const base = trade.base_currency ?? trade.currency;
    const quote = trade.quote_currency ?? 'MGA';
    const baseQty = trade.amount_micro;
    const quoteQty = trade.quote_amount_micro;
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
    const avgRateMga = b && b.qtyMicro > 0 ? b.basisMga / (b.qtyMicro / 1_000_000) : null;
    return {
      currency: row.currency,
      amountMicro: row.amount_micro,
      amount: row.amount_micro / 1_000_000,
      avgRateMga,
    };
  });
}

export async function resetDemoPortfolio(userId: string) {
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM demo_trades WHERE user_id = ?').bind(userId),
    env.DB.prepare('DELETE FROM wallet_leverage_positions WHERE user_id = ? AND demo = 1').bind(userId),
    env.DB.prepare('DELETE FROM demo_holdings WHERE user_id = ?').bind(userId),
    env.DB.prepare(
      `INSERT INTO demo_accounts (user_id, balance, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET balance = excluded.balance, updated_at = excluded.updated_at`,
    ).bind(userId, DEMO_INITIAL_BALANCE_MGA, now),
  ]);
}

export async function getDemoState(userId: string) {
  const [balances, holdings, trades] = await Promise.all([
    getDemoBalances(userId),
    getDemoHoldings(userId),
    getDemoTrades(userId, 50),
  ]);
  return {
    initialBalance: DEMO_INITIAL_BALANCE_MGA,
    balance: balances.MGA ?? 0,
    balances,
    holdings,
    trades,
  };
}
