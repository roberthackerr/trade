-- Real FX trading against the wallet: foreign-currency holdings and the
-- immutable trade blotter. Amounts are stored as integer micro-units
-- (1 unit of foreign currency = 1_000_000 micro) and MGA totals as integer
-- ariary, so no floating-point money math ever reaches the ledger.

CREATE TABLE IF NOT EXISTS wallet_holdings (
  user_id TEXT NOT NULL REFERENCES wallet_users(id) ON DELETE CASCADE,
  currency TEXT NOT NULL,
  amount_micro INTEGER NOT NULL DEFAULT 0 CHECK (amount_micro >= 0),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, currency)
);

CREATE TABLE IF NOT EXISTS wallet_trades (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES wallet_users(id) ON DELETE CASCADE,
  currency TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  amount_micro INTEGER NOT NULL CHECK (amount_micro > 0),
  rate_micro INTEGER NOT NULL CHECK (rate_micro > 0),
  total_mga INTEGER NOT NULL CHECK (total_mga > 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS wallet_trades_user_created_idx
  ON wallet_trades(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS wallet_holdings_user_idx
  ON wallet_holdings(user_id);
