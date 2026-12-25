-- Password-reset tokens issued by an administrator (link shared out of
-- band, e.g. WhatsApp/e-mail). Only the SHA-256 hash of the token is stored.

CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES wallet_users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  used_at INTEGER
);

CREATE INDEX IF NOT EXISTS password_resets_user_idx
  ON password_resets(user_id);
CREATE INDEX IF NOT EXISTS password_resets_expiry_idx
  ON password_resets(expires_at);
