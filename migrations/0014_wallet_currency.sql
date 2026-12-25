-- 0014: per-user wallet currency (MGA by default) + crypto deposits.
--
-- - wallet_users.wallet_currency: the user's own portfolio currency.
--   MGA when never picked; conversion on /convert targets it by default.
-- - wallet_requests.currency / amount_micro: Mobile Money deposits are
--   credited in Ariary (MGA, whole units in `amount`).
-- - wallet_crypto_deposits: crypto deposits are credited in the deposited
--   asset (stored as integer micro-units). Kept in its own table because
--   wallet_requests.operator is restricted to Mobile Money operators by a
--   CHECK constraint that D1 cannot rewrite via a table rebuild.
-- - wallet_requests_all: unified read view (Mobile Money + crypto) used by
--   the wallet and admin request listings; crypto rows surface with
--   operator = 'crypto' and their asset in `currency`.
-- - min_base_micro: reset to the technical floor (1 micro-unit) so the
--   admin-configured MGA order minimum governs /chart instead of a static
--   0.001-unit floor.

ALTER TABLE wallet_users ADD COLUMN wallet_currency TEXT NOT NULL DEFAULT 'MGA';

ALTER TABLE wallet_requests ADD COLUMN currency TEXT NOT NULL DEFAULT 'MGA';
ALTER TABLE wallet_requests ADD COLUMN amount_micro INTEGER;
UPDATE wallet_requests SET amount_micro = amount * 1000000 WHERE amount_micro IS NULL;

CREATE TABLE IF NOT EXISTS wallet_crypto_deposits (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES wallet_accounts(user_id),
  currency TEXT NOT NULL,
  amount_micro INTEGER NOT NULL CHECK (amount_micro > 0),
  reference TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  rejection_reason TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  reviewed_at INTEGER,
  reviewed_by TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS wallet_crypto_deposit_reference_idx
  ON wallet_crypto_deposits(currency, reference)
  WHERE reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS wallet_crypto_deposits_user_created_idx
  ON wallet_crypto_deposits(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS wallet_crypto_deposits_review_idx
  ON wallet_crypto_deposits(status, created_at DESC);

DROP VIEW IF EXISTS wallet_requests_all;
CREATE VIEW wallet_requests_all AS
  SELECT id, user_id, kind, amount, fee, net_amount, operator, reference,
         phone, account_name, status, rejection_reason, created_at,
         reviewed_at, reviewed_by, currency, amount_micro
  FROM wallet_requests
  UNION ALL
  SELECT id, user_id, 'deposit',
         CASE WHEN amount_micro >= 1000000 THEN amount_micro / 1000000 ELSE 1 END,
         0,
         CASE WHEN amount_micro >= 1000000 THEN amount_micro / 1000000 ELSE 1 END,
         'crypto', reference, NULL, NULL, status, rejection_reason,
         created_at, reviewed_at, reviewed_by, currency, amount_micro
  FROM wallet_crypto_deposits;

INSERT INTO platform_settings (key, value) VALUES ('min_base_micro', '1')
  ON CONFLICT(key) DO UPDATE SET value = '1';
