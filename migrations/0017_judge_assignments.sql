-- Judge assignments (#28): which questions, teams and languages a judge grades. Each empty means "all"; a judge with
-- all three empty grades everything. Questions are a question set ("1–10, 15, 2/5, odd"), by number; teams and
-- languages are ids (ones since deleted are ignored when read).
ALTER TABLE permissions ADD COLUMN assigned_questions TEXT NOT NULL DEFAULT '';
ALTER TABLE permissions ADD COLUMN assigned_team_ids TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE permissions ADD COLUMN assigned_language_ids TEXT[] NOT NULL DEFAULT '{}';
