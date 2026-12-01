-- Who graded each answer, and when (#106). An answer is graded once `graded_at` is set: a person gave or changed
-- its points, or marked its question graded. `graded_by` is that person; null on a graded answer means unknown
-- (graded before this was recorded, or the person's account was deleted). Automatic points alone leave it ungraded.
ALTER TABLE answers
  ADD COLUMN graded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN graded_at TIMESTAMPTZ,
  ADD CONSTRAINT answers_graded_by_needs_graded_at CHECK (graded_by IS NULL OR graded_at IS NOT NULL);

-- The per-question mark goes away: answers to questions marked graded, and answers a judge gave points, carry it
-- over as graded by an unknown person.
UPDATE answers a
SET graded_at = a.updated_at
FROM questions q
WHERE q.id = a.question_id AND (q.graded OR a.points_awarded IS NOT NULL);

ALTER TABLE questions DROP COLUMN graded;
