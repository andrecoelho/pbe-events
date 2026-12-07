-- The device a session signed in on (#98): its address and browser, recorded at sign-in and refreshed when the
-- address changes. location is the city for that address (#99), cleared when the address changes.
ALTER TABLE sessions ADD COLUMN ip TEXT;
ALTER TABLE sessions ADD COLUMN user_agent TEXT;
ALTER TABLE sessions ADD COLUMN location TEXT;
