-- 0019: NRBTrade Master AI — paid access + prediction history.
--
-- - wallet_ai_access: one row per user with an active/expired AI pass.
--   Purchase deducts the configured MGA price from the wallet balance.
-- - wallet_ai_predictions: every AI/indicator prediction served to a user.
-- - platform_settings: ai_enabled / ai_price_mga / ai_duration_days /
--   ai_provider (groq | gemini | meta), editable from the admin site tab.

CREATE TABLE IF NOT EXISTS wallet_ai_access (
  user_id TEXT PRIMARY KEY REFERENCES wallet_users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired')),
  expires_at INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'purchase',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS wallet_ai_predictions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES wallet_users(id) ON DELETE CASCADE,
  base_currency TEXT NOT NULL,
  quote_currency TEXT NOT NULL,
  horizon_sec INTEGER NOT NULL,
  direction TEXT NOT NULL,
  confidence INTEGER NOT NULL,
  predicted_change_pct REAL NOT NULL,
  summary TEXT,
  reasons TEXT,
  risk TEXT,
  source TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  price REAL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS wallet_ai_predictions_user_created_idx
  ON wallet_ai_predictions(user_id, created_at DESC);

INSERT INTO platform_settings (key, value) VALUES
  ('ai_enabled', '1'),
  ('ai_price_mga', '10000'),
  ('ai_duration_days', '30'),
  ('ai_provider', 'gemini')
ON CONFLICT(key) DO NOTHING;
