-- 0017: Trust Wallet multi-network crypto + saved withdrawal addresses.
--
-- - wallet_crypto_deposits.network_id / wallet_crypto_withdrawals.network_id:
--   stable network identifier (trc20, bep20, erc20, bitcoin...) next to the
--   human-readable label already stored in `network`. Backfilled from the
--   labels written by migration 0016.
-- - wallet_crypto_addresses: per-user address book for crypto withdrawals
--   (for example a user's own Trust Wallet receive address per asset/network).

ALTER TABLE wallet_crypto_deposits ADD COLUMN network_id TEXT;
ALTER TABLE wallet_crypto_withdrawals ADD COLUMN network_id TEXT;

UPDATE wallet_crypto_deposits SET network_id = CASE network
  WHEN 'TRC-20 (Tron)' THEN 'trc20'
  WHEN 'Ethereum (ERC-20)' THEN 'erc20'
  WHEN 'ERC-20 (Ethereum)' THEN 'erc20'
  WHEN 'BEP-20 (BNB Smart Chain)' THEN 'bep20'
  WHEN 'Bitcoin' THEN 'bitcoin'
  WHEN 'Solana' THEN 'solana'
  WHEN 'XRP Ledger' THEN 'xrp'
  WHEN 'Cardano' THEN 'cardano'
  WHEN 'Dogecoin' THEN 'dogecoin'
  WHEN 'Litecoin' THEN 'litecoin'
END WHERE network_id IS NULL;

UPDATE wallet_crypto_withdrawals SET network_id = CASE network
  WHEN 'TRC-20 (Tron)' THEN 'trc20'
  WHEN 'Ethereum (ERC-20)' THEN 'erc20'
  WHEN 'ERC-20 (Ethereum)' THEN 'erc20'
  WHEN 'BEP-20 (BNB Smart Chain)' THEN 'bep20'
  WHEN 'Bitcoin' THEN 'bitcoin'
  WHEN 'Solana' THEN 'solana'
  WHEN 'XRP Ledger' THEN 'xrp'
  WHEN 'Cardano' THEN 'cardano'
  WHEN 'Dogecoin' THEN 'dogecoin'
  WHEN 'Litecoin' THEN 'litecoin'
END WHERE network_id IS NULL;

CREATE TABLE IF NOT EXISTS wallet_crypto_addresses (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES wallet_users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  currency TEXT NOT NULL,
  network TEXT NOT NULL,
  network_id TEXT NOT NULL,
  address TEXT NOT NULL,
  memo TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE(user_id, currency, network_id, address)
);

CREATE INDEX IF NOT EXISTS wallet_crypto_addresses_user_created_idx
  ON wallet_crypto_addresses(user_id, created_at DESC);

DROP VIEW IF EXISTS wallet_requests_all;
CREATE VIEW wallet_requests_all AS
  SELECT id, user_id, kind, amount, fee, net_amount, operator, reference,
         phone, account_name, status, rejection_reason, created_at,
         reviewed_at, reviewed_by, currency, amount_micro,
         fee * 1000000 AS fee_micro, net_amount * 1000000 AS net_micro,
         NULL AS address, NULL AS network, NULL AS memo, NULL AS network_id
  FROM wallet_requests
  UNION ALL
  SELECT id, user_id, 'deposit',
         CASE WHEN amount_micro >= 1000000 THEN amount_micro / 1000000 ELSE 1 END,
         0,
         CASE WHEN amount_micro >= 1000000 THEN amount_micro / 1000000 ELSE 1 END,
         'crypto', reference, NULL, NULL, status, rejection_reason,
         created_at, reviewed_at, reviewed_by, currency, amount_micro,
         0, amount_micro,
         NULL, network, NULL, network_id
  FROM wallet_crypto_deposits
  UNION ALL
  SELECT id, user_id, 'withdrawal',
         CASE WHEN amount_micro >= 1000000 THEN amount_micro / 1000000 ELSE 1 END,
         CASE WHEN fee_micro >= 1000000 THEN fee_micro / 1000000 ELSE (CASE WHEN fee_micro > 0 THEN 1 ELSE 0 END) END,
         CASE WHEN net_micro >= 1000000 THEN net_micro / 1000000 ELSE 1 END,
         'crypto', tx_hash, NULL, NULL, status, rejection_reason,
         created_at, reviewed_at, reviewed_by, currency, amount_micro,
         fee_micro, net_micro,
         address, network, memo, network_id
  FROM wallet_crypto_withdrawals;
