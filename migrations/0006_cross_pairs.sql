-- Cross-currency trading: every trade now records both legs of the pair.
-- `currency` stays as the base currency for backward compatibility, and
-- `total_mga` keeps the MGA value of the quote leg so history, limits and
-- P&L stay expressed in the wallet's main currency.

ALTER TABLE wallet_trades ADD COLUMN base_currency TEXT;
ALTER TABLE wallet_trades ADD COLUMN quote_currency TEXT;
ALTER TABLE wallet_trades ADD COLUMN quote_amount_micro INTEGER;

UPDATE wallet_trades
SET base_currency = currency,
    quote_currency = 'MGA',
    quote_amount_micro = total_mga * 1000000
WHERE base_currency IS NULL;

CREATE INDEX IF NOT EXISTS wallet_trades_user_pair_idx
  ON wallet_trades(user_id, base_currency, quote_currency, created_at DESC);
