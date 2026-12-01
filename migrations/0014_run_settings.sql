-- The run's settings (#23) in one JSONB object, validated by the server (src/runSettings.ts), which fills in the
-- defaults for anything missing. Later settings need no migration. The grace period moves into it.
ALTER TABLE runs ADD COLUMN settings JSONB NOT NULL DEFAULT '{}'::jsonb;

UPDATE runs SET settings = jsonb_build_object('gracePeriod', grace_period);

ALTER TABLE runs DROP COLUMN grace_period;
