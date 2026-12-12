-- Presenter codes (#117): each event's presenter screen opens at /join with its own code, like a team's, so it can be
-- shown anywhere without signing in. Same alphabet and length as team codes (new_join_code(), 0004); /join tries
-- team codes first.
ALTER TABLE runs ADD COLUMN presenter_code TEXT NOT NULL DEFAULT new_join_code();
ALTER TABLE runs ADD CONSTRAINT runs_presenter_code_key UNIQUE (presenter_code);
