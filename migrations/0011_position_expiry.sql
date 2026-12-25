-- Timed positions: a buy order may carry a validity duration. When it expires
-- the position is closed automatically at the live market price by a lazy,
-- idempotent server-side job (no cron, no polling loop).
--
-- expiry_status: NULL  = ordinary order (no expiry)
--                'open' = timed position waiting for expiry
--                'closing' = claim taken by a request (in-flight close)
--                'closed' = auto-closed at market
--                'cancelled' = nothing left to close (already sold manually)

ALTER TABLE wallet_trades ADD COLUMN expires_at INTEGER;
ALTER TABLE wallet_trades ADD COLUMN expiry_status TEXT;
ALTER TABLE wallet_trades ADD COLUMN closed_at INTEGER;
ALTER TABLE wallet_trades ADD COLUMN close_trade_id TEXT;
ALTER TABLE wallet_trades ADD COLUMN close_rate_micro INTEGER;

CREATE INDEX IF NOT EXISTS wallet_trades_expiry_idx
  ON wallet_trades(expiry_status, expires_at);

ALTER TABLE demo_trades ADD COLUMN expires_at INTEGER;
ALTER TABLE demo_trades ADD COLUMN expiry_status TEXT;
ALTER TABLE demo_trades ADD COLUMN closed_at INTEGER;
ALTER TABLE demo_trades ADD COLUMN close_trade_id TEXT;
ALTER TABLE demo_trades ADD COLUMN close_rate_micro INTEGER;

CREATE INDEX IF NOT EXISTS demo_trades_expiry_idx
  ON demo_trades(expiry_status, expires_at);
