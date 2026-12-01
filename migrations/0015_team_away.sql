-- Away detection (#97): each team's counted time away during the event's run (one run per event), which survives a
-- server restart. `away_ms` is the time beyond each absence's grace period; `last_ended_at` (server time, ms) is the end
-- of the latest absence counted, so an absence the team page sends again after a reconnect isn't counted twice.
CREATE TABLE team_away (
  team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
  away_ms BIGINT NOT NULL DEFAULT 0 CHECK (away_ms >= 0),
  last_ended_at BIGINT NOT NULL DEFAULT 0
);
