-- Persist each user's preferred trading pair (chart + trade pages) in the
-- database so a page reload restores it instead of falling back to BTC/USD.
ALTER TABLE wallet_users ADD COLUMN pair_base TEXT NOT NULL DEFAULT 'BTC';
ALTER TABLE wallet_users ADD COLUMN pair_quote TEXT NOT NULL DEFAULT 'USD';
