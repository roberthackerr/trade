PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS wallet_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  name TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS wallet_accounts (
  user_id TEXT PRIMARY KEY REFERENCES wallet_users(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS wallet_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES wallet_users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS wallet_sessions_expiry_idx ON wallet_sessions(expires_at);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS admin_sessions_expiry_idx ON admin_sessions(expires_at);

CREATE TABLE IF NOT EXISTS wallet_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES wallet_accounts(user_id),
  kind TEXT NOT NULL CHECK (kind IN ('deposit', 'withdrawal')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  fee INTEGER NOT NULL DEFAULT 0 CHECK (fee >= 0),
  net_amount INTEGER NOT NULL CHECK (net_amount >= 0),
  operator TEXT NOT NULL CHECK (operator IN ('mvola', 'orange_money', 'airtel')),
  reference TEXT,
  phone TEXT,
  account_name TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'paid')),
  rejection_reason TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  reviewed_at INTEGER,
  reviewed_by TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS wallet_deposit_reference_unique_idx
  ON wallet_requests(operator, reference)
  WHERE kind = 'deposit' AND reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS wallet_requests_user_created_idx
  ON wallet_requests(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS wallet_requests_review_idx
  ON wallet_requests(status, created_at DESC);

CREATE TABLE IF NOT EXISTS wallet_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES wallet_users(id),
  request_id TEXT NOT NULL REFERENCES wallet_requests(id),
  entry_type TEXT NOT NULL CHECK (entry_type IN ('deposit_credit', 'withdrawal_hold', 'withdrawal_refund')),
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(request_id, entry_type)
);

CREATE TRIGGER IF NOT EXISTS wallet_ledger_no_update
BEFORE UPDATE ON wallet_ledger
BEGIN
  SELECT RAISE(ABORT, 'wallet ledger entries are immutable');
END;

CREATE TRIGGER IF NOT EXISTS wallet_ledger_no_delete
BEFORE DELETE ON wallet_ledger
BEGIN
  SELECT RAISE(ABORT, 'wallet ledger entries are immutable');
END;

CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO platform_settings (key, value) VALUES
  ('min_deposit_amount', '1000'),
  ('max_deposit_amount', '10000000'),
  ('min_withdrawal_amount', '5000'),
  ('withdrawal_fee_percent', '2'),
  ('merchant_mvola_number', ''),
  ('merchant_mvola_name', ''),
  ('merchant_orange_money_number', ''),
  ('merchant_orange_money_name', ''),
  ('merchant_airtel_number', ''),
  ('merchant_airtel_name', '');
