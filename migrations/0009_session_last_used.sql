-- When each session was last used, for the admin pages' "Last active". It was worked out from expires_at (renewed
-- to 30 days out on use), but 0003 gave every session that existed then an expires_at of "30 days from the
-- migration", so those users all looked active at the moment the migration ran.
ALTER TABLE sessions ADD COLUMN last_used_at TIMESTAMPTZ;

-- Sessions still carrying 0003's stamp have an unknown last use, so they stay NULL. Every one of them has the same
-- expires_at: 0003 ran in one transaction, where CURRENT_TIMESTAMP was also its schema_migrations.applied_at.
-- The rest were created or renewed since, so their last use is 30 days before they expire (to within a day, since
-- sessions renew at most once a day).
UPDATE sessions SET last_used_at = expires_at - INTERVAL '30 days'
WHERE expires_at IS DISTINCT FROM (
  SELECT applied_at + INTERVAL '30 days' FROM schema_migrations
  WHERE name = '0003_session_expiry_and_super_admin.sql'
);
