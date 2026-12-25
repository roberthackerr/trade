-- Admin user management: manual balance adjustments + platform toggles/banner.

CREATE TABLE IF NOT EXISTS wallet_adjustments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES wallet_users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL,
  admin TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS wallet_adjustments_user_idx
  ON wallet_adjustments(user_id, created_at DESC);

INSERT OR IGNORE INTO platform_settings (key, value) VALUES
  ('announcement_active', '0'),
  ('announcement_text', ''),
  ('announcement_level', 'info'),
  ('trading_enabled', '1'),
  ('deposits_enabled', '1'),
  ('withdrawals_enabled', '1'),
  ('position_durations', '15,60,300,900,3600,86400,604800,2592000');
