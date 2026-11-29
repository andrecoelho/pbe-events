-- PG (Points General) and PS (Points Specific) behaved the same; only the label differed. Both become P (Points).
-- Guidance for judges on how specific an answer must be goes in the clarification field.

-- Drop the type check by what it checks rather than by name, in case production named it differently.
DO $$
DECLARE
  name TEXT;
BEGIN
  FOR name IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'questions'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%type%'
  LOOP
    EXECUTE format('ALTER TABLE questions DROP CONSTRAINT %I', name);
  END LOOP;
END $$;

UPDATE questions SET type = 'P' WHERE type IN ('PG', 'PS');

-- P = Points, TF = True/False, FB = Fill in the Blank
ALTER TABLE questions ADD CONSTRAINT questions_type_check CHECK (type IN ('P', 'TF', 'FB'));
