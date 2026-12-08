-- Signing up confirms the email first (#20): a 6-digit code is emailed, and the account is created only once it is
-- typed in. One code per address (lowercased); only its hash is stored. A code works for a limited time and a
-- limited number of wrong tries.
CREATE TABLE signup_codes (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ NOT NULL
);
