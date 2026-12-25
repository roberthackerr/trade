-- Demo trading mode: a per-user preference persisted server-side, plus an
-- isolated virtual portfolio (default 10,000,000 Ar) so demo orders never
-- touch the real wallet ledger.

ALTER TABLE wallet_users ADD COLUMN demo_mode INTEGER NOT NULL DEFAULT 0 CHECK (demo_mode IN (0, 1));

CREATE TABLE IF NOT EXISTS demo_accounts (
  user_id TEXT PRIMARY KEY REFERENCES wallet_users(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL DEFAULT 10000000 CHECK (balance >= 0),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS demo_holdings (
  user_id TEXT NOT NULL REFERENCES wallet_users(id) ON DELETE CASCADE,
  currency TEXT NOT NULL,
  amount_micro INTEGER NOT NULL DEFAULT 0 CHECK (amount_micro >= 0),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, currency)
);

CREATE TABLE IF NOT EXISTS demo_trades (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES wallet_users(id) ON DELETE CASCADE,
  currency TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  amount_micro INTEGER NOT NULL CHECK (amount_micro > 0),
  rate_micro INTEGER NOT NULL CHECK (rate_micro > 0),
  total_mga INTEGER NOT NULL CHECK (total_mga > 0),
  base_currency TEXT NOT NULL,
  quote_currency TEXT NOT NULL,
  quote_amount_micro INTEGER NOT NULL CHECK (quote_amount_micro > 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS demo_trades_user_created_idx
  ON demo_trades(user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS demo_holdings_user_idx
  ON demo_holdings(user_id);
