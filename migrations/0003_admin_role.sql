ALTER TABLE wallet_users
  ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1));

UPDATE wallet_users SET is_admin = 1 WHERE email = 'tojolinos@gmail.com';

CREATE INDEX IF NOT EXISTS wallet_users_admin_idx ON wallet_users(is_admin);
