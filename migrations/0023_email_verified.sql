-- When the account's email was last proved to reach its owner (#20): a code typed in at signup or on an email change,
-- or an emailed reset link used. NULL until then (every account made before this), and again after an admin changes
-- the email. The signup codes table now holds codes for any address being confirmed.
ALTER TABLE users ADD COLUMN email_verified_at TIMESTAMPTZ;
ALTER TABLE signup_codes RENAME TO email_codes;
