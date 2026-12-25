-- 0018: persistent user notifications (notification center + gain toasts).
--
-- Rows are created server-side on money events: deposit credited, deposit
-- or withdrawal refused, withdrawal paid, and realized gains/losses on
-- spot sells and leverage closes. The web app polls unread notifications,
-- and gain/loss entries are surfaced as animated toasts.

CREATE TABLE IF NOT EXISTS wallet_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES wallet_users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT,
  amount_micro INTEGER,
  currency TEXT,
  link TEXT,
  is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1)),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS wallet_notifications_user_created_idx
  ON wallet_notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS wallet_notifications_user_unread_idx
  ON wallet_notifications(user_id, is_read, created_at DESC);
