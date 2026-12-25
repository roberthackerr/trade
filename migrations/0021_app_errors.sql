-- 0021: application error reports (client + server) for diagnosing failures
-- that would otherwise only show the global error shell.
CREATE TABLE IF NOT EXISTS app_errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  message TEXT NOT NULL,
  stack TEXT,
  component_stack TEXT,
  digest TEXT,
  route TEXT,
  url TEXT,
  user_agent TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS app_errors_created_idx
  ON app_errors(created_at DESC);
