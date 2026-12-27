-- Public trader identity: unique username and uploaded avatar stored in D1.
ALTER TABLE wallet_users ADD COLUMN username TEXT;
ALTER TABLE wallet_users ADD COLUMN avatar_updated_at INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS wallet_users_username_unique_idx
  ON wallet_users(username COLLATE NOCASE)
  WHERE username IS NOT NULL AND username <> '';

CREATE TABLE IF NOT EXISTS user_avatars (
  user_id TEXT PRIMARY KEY REFERENCES wallet_users(id) ON DELETE CASCADE,
  mime TEXT NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  bytes BLOB NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
