-- A True/False question has one answer whatever the language (#9). It was stored on every translation as
-- "true"/"false", so the languages could disagree. It now lives once on the question.
ALTER TABLE questions ADD COLUMN true_false_answer BOOLEAN;

-- Take each TF question's answer from its translations. Where they disagree, the earliest-written translation
-- (the language the question was written in) wins; a question with no translations gets false.
UPDATE questions q
SET true_false_answer = COALESCE(
  (
    SELECT lower(trim(t.answer)) = 'true'
    FROM translations t
    WHERE t.question_id = q.id
    ORDER BY t.created_at, t.id
    LIMIT 1
  ),
  false
)
WHERE q.type = 'TF';

-- The translations' copies are no longer read.
UPDATE translations t SET answer = '' FROM questions q WHERE q.id = t.question_id AND q.type = 'TF';

ALTER TABLE questions ADD CONSTRAINT questions_true_false_answer_check
  CHECK (type <> 'TF' OR true_false_answer IS NOT NULL);
