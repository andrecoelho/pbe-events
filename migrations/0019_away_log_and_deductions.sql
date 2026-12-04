-- Time away in detail and point deductions (#108). Organizers decide how time away affects a result; the app shows
-- the facts and records the decision.

-- Each team's time away, entry by entry: every absence that counted (`away_ms` long, `counted_ms` of it beyond the
-- grace period, `item` the question number and phase or the slide on screen when it started), and every reset of
-- its total by a host (`away_ms` is the total before; `user_name` who reset it). Times are server ms since the epoch.
-- Back to start and Erase all answers clear it, with the totals.
CREATE TABLE team_away_log (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('absence', 'reset')),
  started_at BIGINT NOT NULL,
  ended_at BIGINT,
  away_ms BIGINT NOT NULL CHECK (away_ms >= 0),
  counted_ms BIGINT,
  item JSONB,
  user_name TEXT
);

CREATE INDEX team_away_log_team ON team_away_log (team_id, started_at);

-- A team's point deduction, set by an owner or admin on the Results page: the final points are its points minus
-- this. Back to start and Erase all answers clear it, like time away.
CREATE TABLE team_deductions (
  team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
  points INTEGER NOT NULL CHECK (points > 0),
  updated_by_name TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
