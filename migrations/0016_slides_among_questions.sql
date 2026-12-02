-- Slides among the questions (#25): a slide sits right before a question (`before_question_id`; null: after the last
-- question), and slides are numbered in that order, apart from the questions. A pause slide (`type` 'pause') pauses the
-- event when it's shown and counts down `seconds` (0: no countdown). The title screen becomes each event's first slide.
ALTER TABLE slides ADD COLUMN type TEXT NOT NULL DEFAULT 'slide' CHECK (type IN ('slide', 'pause'));
ALTER TABLE slides ADD COLUMN seconds INTEGER NOT NULL DEFAULT 0 CHECK (seconds >= 0);
ALTER TABLE slides ADD COLUMN before_question_id TEXT REFERENCES questions(id) ON DELETE SET NULL;

-- Every slide so far came before the questions.
UPDATE slides s SET before_question_id = (
  SELECT q.id FROM questions q WHERE q.event_id = s.event_id ORDER BY q.number LIMIT 1
);

-- Room for the title slide at 1 (through negative numbers: number is unique per event).
UPDATE slides SET number = -(number + 1);
UPDATE slides SET number = -number;

INSERT INTO slides (id, event_id, number, content, before_question_id)
SELECT gen_random_uuid()::text, e.id, 1,
  'PATHFINDER BIBLE EXPERIENCE' || COALESCE(E'\n\n' || NULLIF(TRIM(e.title_remarks), ''), ''),
  (SELECT q.id FROM questions q WHERE q.event_id = e.id ORDER BY q.number LIMIT 1)
FROM events e;

ALTER TABLE events DROP COLUMN title_remarks;

-- Items saved on screen as the title or a slide by number can't be found any more.
UPDATE runs SET active_item = NULL WHERE active_item->>'type' IN ('title', 'slide');

-- What screens show while the run is paused (#25): the host's own timer for the pause message, and whether the pause
-- slide on screen was replaced by that message. The message itself is a run setting.
ALTER TABLE runs ADD COLUMN pause JSONB NOT NULL DEFAULT '{}'::jsonb;
