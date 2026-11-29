-- A Fill in the blank question is worth 1 point per blank (#63); the server now sets its points from the
-- prompt's blanks (2 or more underscores, src/fillInTheBlank.ts). Bring existing ones in line. Where the
-- languages disagree on the number of blanks, the largest count wins; a question with no blanks gets 1.
UPDATE questions q
SET max_points = GREATEST(
  1,
  (SELECT coalesce(max(regexp_count(t.prompt, '_{2,}')), 0) FROM translations t WHERE t.question_id = q.id)
)
WHERE q.type = 'FB';
