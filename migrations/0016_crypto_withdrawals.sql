-- 0016: crypto withdrawals + network metadata on crypto deposits.
--
-- - wallet_crypto_deposits.network records the network announced to the user
--   when the deposit request was submitted (the configured network can change
--   later without rewriting older requests).
-- - wallet_crypto_withdrawals stores destination address/network/memo and the
--   payout transaction hash. The asset is reserved from wallet_holdings when
--   the request is created; rejecting refunds it.
-- - wallet_requests_all exposes the unified transfer history (Mobile Money +
--   crypto deposits + crypto withdrawals) with the crypto-specific columns.

ALTER TABLE wallet_crypto_deposits ADD COLUMN network TEXT;

CREATE TABLE IF NOT EXISTS wallet_crypto_withdrawals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES wallet_accounts(user_id),
  currency TEXT NOT NULL,
  amount_micro INTEGER NOT NULL CHECK (amount_micro > 0),
  fee_micro INTEGER NOT NULL DEFAULT 0 CHECK (fee_micro >= 0),
  net_micro INTEGER NOT NULL CHECK (net_micro > 0),
  network TEXT NOT NULL,
  address TEXT NOT NULL,
  memo TEXT,
  tx_hash TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'paid')),
  rejection_reason TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  reviewed_at INTEGER,
  reviewed_by TEXT,
  paid_at INTEGER
);

CREATE INDEX IF NOT EXISTS wallet_crypto_withdrawals_user_created_idx
  ON wallet_crypto_withdrawals(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS wallet_crypto_withdrawals_review_idx
  ON wallet_crypto_withdrawals(status, created_at DESC);

DROP VIEW IF EXISTS wallet_requests_all;
CREATE VIEW wallet_requests_all AS
  SELECT id, user_id, kind, amount, fee, net_amount, operator, reference,
         phone, account_name, status, rejection_reason, created_at,
         reviewed_at, reviewed_by, currency, amount_micro,
         fee * 1000000 AS fee_micro, net_amount * 1000000 AS net_micro,
         NULL AS address, NULL AS network, NULL AS memo
  FROM wallet_requests
  UNION ALL
  SELECT id, user_id, 'deposit',
         CASE WHEN amount_micro >= 1000000 THEN amount_micro / 1000000 ELSE 1 END,
         0,
         CASE WHEN amount_micro >= 1000000 THEN amount_micro / 1000000 ELSE 1 END,
         'crypto', reference, NULL, NULL, status, rejection_reason,
         created_at, reviewed_at, reviewed_by, currency, amount_micro,
         0, amount_micro,
         NULL, network, NULL
  FROM wallet_crypto_deposits
  UNION ALL
  SELECT id, user_id, 'withdrawal',
         CASE WHEN amount_micro >= 1000000 THEN amount_micro / 1000000 ELSE 1 END,
         CASE WHEN fee_micro >= 1000000 THEN fee_micro / 1000000 ELSE (CASE WHEN fee_micro > 0 THEN 1 ELSE 0 END) END,
         CASE WHEN net_micro >= 1000000 THEN net_micro / 1000000 ELSE 1 END,
         'crypto', tx_hash, NULL, NULL, status, rejection_reason,
         created_at, reviewed_at, reviewed_by, currency, amount_micro,
         fee_micro, net_micro,
         address, network, memo
  FROM wallet_crypto_withdrawals;
