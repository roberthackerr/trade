-- Leverage (margin) trading: admin-configurable maximum leverage and an
-- isolated margin-position ledger. Margin is debited from the quote balance;
-- the leveraged notional exposure is tracked in wallet_leverage_positions
-- (real and demo share the table through the `demo` flag). Closing credits
-- margin +/- P&L back to the quote balance, capped at zero loss of margin.

INSERT OR IGNORE INTO platform_settings (key, value) VALUES ('max_leverage', '1');

CREATE TABLE IF NOT EXISTS wallet_leverage_positions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES wallet_users(id) ON DELETE CASCADE,
  demo INTEGER NOT NULL DEFAULT 0 CHECK (demo IN (0, 1)),
  base_currency TEXT NOT NULL,
  quote_currency TEXT NOT NULL,
  amount_micro INTEGER NOT NULL CHECK (amount_micro > 0),
  entry_rate_micro INTEGER NOT NULL CHECK (entry_rate_micro > 0),
  notional_micro INTEGER NOT NULL CHECK (notional_micro > 0),
  margin_micro INTEGER NOT NULL CHECK (margin_micro > 0),
  leverage INTEGER NOT NULL CHECK (leverage >= 1),
  entry_total_mga INTEGER NOT NULL CHECK (entry_total_mga > 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closing', 'closed', 'liquidated', 'cancelled')),
  opened_at INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at INTEGER,
  closed_at INTEGER,
  close_rate_micro INTEGER,
  close_reason TEXT,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS wallet_leverage_positions_user_idx
  ON wallet_leverage_positions(user_id, demo, status);

CREATE INDEX IF NOT EXISTS wallet_leverage_positions_due_idx
  ON wallet_leverage_positions(status, expires_at);
