-- MFT (Medium-Frequency Trading) strategy + AI strategy/duration advice.
--
-- A buy/hold position can follow either 'spot' (classic 1x cash) or 'mft'
-- (medium-frequency, unleveraged, longer medium-term durations). Both modes
-- may be kept open-ended (expires_at NULL) or temporarily (expires_at set).
-- Existing rows default to 'spot' so no historical trade is rewritten.

ALTER TABLE wallet_trades ADD COLUMN strategy TEXT NOT NULL DEFAULT 'spot';
ALTER TABLE demo_trades ADD COLUMN strategy TEXT NOT NULL DEFAULT 'spot';
ALTER TABLE wallet_leverage_positions ADD COLUMN strategy TEXT NOT NULL DEFAULT 'spot';

ALTER TABLE wallet_ai_predictions ADD COLUMN strategy TEXT;
ALTER TABLE wallet_ai_predictions ADD COLUMN recommended_duration_sec INTEGER;

INSERT INTO platform_settings (key, value) VALUES
  ('mft_durations', '900,3600,14400,43200,86400,259200,604800,2592000')
ON CONFLICT(key) DO NOTHING;
