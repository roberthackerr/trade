-- Optional KYC (know-your-customer) identity verification.
-- Privacy by design: the full document number is never stored, only its
-- last 4 characters. An administrator verifies the actual document through
-- a secure channel (same manual workflow already used for Mobile Money
-- requests), then marks the submission verified or rejected here.
CREATE TABLE IF NOT EXISTS kyc_submissions (
  user_id TEXT PRIMARY KEY REFERENCES wallet_users(id) ON DELETE CASCADE,
  legal_name TEXT NOT NULL,
  birth_date TEXT NOT NULL,
  nationality TEXT NOT NULL,
  document_type TEXT NOT NULL CHECK (document_type IN ('passport', 'national_id', 'driving_license')),
  document_last4 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected')),
  reviewer_note TEXT,
  submitted_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  reviewed_at INTEGER,
  reviewed_by TEXT
);

CREATE INDEX IF NOT EXISTS kyc_submissions_status_idx ON kyc_submissions(status, updated_at DESC);
