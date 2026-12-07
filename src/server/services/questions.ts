// Questions and their translations. Callers check permissions first.
import { fillInTheBlankPoints } from '@/fillInTheBlank';
import { badRequest } from '@/server/http/route';
import { regradeAnswers } from '@/server/services/answers';
import { reanchorSlides, renumberSlides } from '@/server/services/slides';
import { sql } from 'bun';

import type { QuestionType } from '@/types';

export type { QuestionType };

export interface Question {
  id: string;
  number: number;
  type: QuestionType;
  max_points: number;
  seconds: number;
  // The answer of a TF question (null for other types). TF answers live here, not on the translations (#9).
  true_false_answer: boolean | null;
  event_id: string;
}

export interface Translation {
  id: string;
  prompt: string;
  answer: string;
  clarification: string | null;
  language_id: string;
  question_id: string;
}

// Question numbers are unique per event, so renumbering goes through negative numbers first;
// otherwise two questions can share a number midway through the UPDATE.
type Tx = Bun.TransactionSQL;

// Right above or below a slide (#102).
export type NextToSlide = { slideId: string; where: 'above' | 'below' };

async function shiftNumbers(tx: Tx, eventId: string, from: number, to: number, by: 1 | -1) {
  await tx`
    UPDATE questions SET number = -(number + ${by})
    WHERE event_id = ${eventId} AND number >= ${from} AND number <= ${to}
  `;
  await tx`UPDATE questions SET number = -number WHERE event_id = ${eventId} AND number < 0`;
}

// Sets each Fill in the blank question's points to its blank count (#63), for one question or a whole event.
// Callers run it after anything that changes an FB question's prompts or makes a question FB.
export async function syncBlankPoints(where: { questionId: string } | { eventId: string }, tx: Tx | typeof sql = sql) {
  const rows: { id: string; max_points: number; prompts: string[] }[] =
    'questionId' in where
      ? await tx`
          SELECT q.id, q.max_points, coalesce(array_agg(t.prompt) FILTER (WHERE t.id IS NOT NULL), '{}') AS prompts
          FROM questions q LEFT JOIN translations t ON t.question_id = q.id
          WHERE q.id = ${where.questionId} AND q.type = 'FB'
          GROUP BY q.id
        `
      : await tx`
          SELECT q.id, q.max_points, coalesce(array_agg(t.prompt) FILTER (WHERE t.id IS NOT NULL), '{}') AS prompts
          FROM questions q LEFT JOIN translations t ON t.question_id = q.id
          WHERE q.event_id = ${where.eventId} AND q.type = 'FB'
          GROUP BY q.id
        `;

  for (const row of rows) {
    const points = fillInTheBlankPoints(row.prompts);

    if (points !== row.max_points) {
      await tx`UPDATE questions SET max_points = ${points} WHERE id = ${row.id}`;
    }
  }
}

export async function getQuestion(questionId: string): Promise<Question | null> {
  const rows: Question[] = await sql`
    SELECT id, number, type, max_points, seconds, true_false_answer, event_id FROM questions WHERE id = ${questionId}
  `;

  return rows[0] ?? null;
}

// Every question with its translations keyed by language code, for the questions page.
export async function listQuestionsForEditor(eventId: string) {
  const rows: {
    question_id: string;
    number: number;
    type: QuestionType;
    max_points: number;
    seconds: number;
    true_false_answer: boolean | null;
    translation_id: string | null;
    translation_language_code: string | null;
    translation_prompt: string | null;
    translation_answer: string | null;
    translation_clarification: string | null;
  }[] = await sql`
    SELECT
      q.id AS question_id,
      q.number,
      q.type,
      q.max_points,
      q.seconds,
      q.true_false_answer,
      t.id AS translation_id,
      l.code AS translation_language_code,
      t.prompt AS translation_prompt,
      t.answer AS translation_answer,
      t.clarification AS translation_clarification
    FROM questions q
    LEFT JOIN translations t ON q.id = t.question_id
    LEFT JOIN languages l ON t.language_id = l.id
    WHERE q.event_id = ${eventId}
    ORDER BY q.number ASC, l.code ASC
  `;

  const questions = new Map<
    string,
    {
      id: string;
      number: number;
      type: QuestionType;
      maxPoints: number;
      seconds: number;
      trueFalseAnswer: boolean | null;
      translations: Record<
        string,
        { id: string; languageCode: string; prompt: string | null; answer: string | null; clarification: string | null }
      >;
    }
  >();

  for (const row of rows) {
    let question = questions.get(row.question_id);

    if (!question) {
      question = {
        id: row.question_id,
        number: row.number,
        type: row.type,
        maxPoints: row.max_points,
        seconds: row.seconds,
        trueFalseAnswer: row.true_false_answer,
        translations: {}
      };
      questions.set(row.question_id, question);
    }

    // The LEFT JOIN gives a row with no translation for a question that has none.
    if (row.translation_id && row.translation_language_code) {
      question.translations[row.translation_language_code] = {
        id: row.translation_id,
        languageCode: row.translation_language_code,
        prompt: row.translation_prompt,
        answer: row.translation_answer,
        clarification: row.translation_clarification
      };
    }
  }

  return Object.fromEntries(questions);
}

// Adds a question at the end, or in between (#102), moving the later questions down one: right above question
// `insertBefore` (after the slides before it, which then go before the new one), right below question `insertAfter`
// (before the next question's slides), or right above or below a slide (`nextToSlide`). Null when that question or
// slide doesn't exist.
export async function createQuestion(
  eventId: string,
  question: {
    type: QuestionType;
    maxPoints: number;
    seconds: number;
    insertBefore?: number;
    insertAfter?: number;
    nextToSlide?: NextToSlide;
  }
) {
  const id = Bun.randomUUIDv7();
  // A new TF question starts as False.
  const trueFalseAnswer = question.type === 'TF' ? false : null;
  // A new FB question has no prompt yet, so no blanks: 1 point until it has some (#63).
  const maxPoints = question.type === 'FB' ? 1 : question.maxPoints;
  const { insertBefore, insertAfter } = question;

  const number = await sql.begin(async (tx) => {
    const rows: { max_number: number | null }[] = await tx`
      SELECT MAX(number) AS max_number FROM questions WHERE event_id = ${eventId}
    `;
    const last = rows[0]?.max_number ?? 0;

    if (question.nextToSlide) {
      return await insertNextToSlide(tx, last, question.nextToSlide);
    }

    const at = insertBefore ?? (insertAfter === undefined ? undefined : insertAfter + 1);

    if (at === undefined) {
      await insertQuestion(tx, last + 1);
      return last + 1;
    }

    const neighbour = insertBefore ?? insertAfter!;

    if (!Number.isInteger(neighbour) || neighbour < 1 || neighbour > last) {
      return null;
    }

    await shiftNumbers(tx, eventId, at, Number.MAX_SAFE_INTEGER, 1);
    await insertQuestion(tx, at);

    if (insertBefore !== undefined) {
      // The question it goes above is now at+1; its slides stay above the new one, where the user saw them.
      await tx`
        UPDATE slides SET before_question_id = ${id}
        WHERE before_question_id = (SELECT id FROM questions WHERE event_id = ${eventId} AND number = ${at + 1})
      `;
    }

    return at;
  });

  // The new question takes the number of the question the slide comes before (one past the last for a slide at the
  // end), and the slides of that group up to the slide (above: before it; below: it too) now come before it.
  async function insertNextToSlide(tx: Tx, last: number, { slideId, where }: NextToSlide) {
    const slides: { number: number; before_question_id: string | null; question_number: number | null }[] = await tx`
      SELECT s.number, s.before_question_id, q.number AS question_number
      FROM slides s
      LEFT JOIN questions q ON q.id = s.before_question_id
      WHERE s.id = ${slideId} AND s.event_id = ${eventId}
    `;
    const slide = slides[0];

    if (!slide) {
      return null;
    }

    const at = slide.question_number ?? last + 1;

    await shiftNumbers(tx, eventId, at, Number.MAX_SAFE_INTEGER, 1);
    await insertQuestion(tx, at);
    await tx`
      UPDATE slides SET before_question_id = ${id}
      WHERE event_id = ${eventId}
        AND before_question_id IS NOT DISTINCT FROM ${slide.before_question_id}
        AND (number < ${slide.number} OR (${where === 'below'} AND number = ${slide.number}))
    `;

    return at;
  }

  async function insertQuestion(tx: Tx, newNumber: number) {
    await tx`
      INSERT INTO questions (id, number, type, max_points, seconds, true_false_answer, event_id)
      VALUES (${id}, ${newNumber}, ${question.type}, ${maxPoints}, ${question.seconds}, ${trueFalseAnswer},
        ${eventId})
    `;
  }

  if (number === null) {
    return null;
  }

  return { id, number, type: question.type, maxPoints, seconds: question.seconds, trueFalseAnswer };
}

// Changes the given fields. A new number moves the question there and shifts the ones in between.
// A question that becomes TF keeps the answer it had as TF before, or starts as False; one that stops being TF
// keeps it too, unused, in case it changes back.
export async function updateQuestion(
  question: Question,
  changes: { number?: number; type?: QuestionType; maxPoints?: number; seconds?: number; trueFalseAnswer?: boolean }
) {
  const type = changes.type ?? question.type;

  if (changes.trueFalseAnswer !== undefined && type !== 'TF') {
    throw badRequest('Only a True/False question has a true/false answer.');
  }

  if (changes.maxPoints !== undefined && type === 'FB') {
    throw badRequest('A fill in the blank question is worth 1 point per blank, so its points can’t be set.');
  }

  const trueFalseAnswer =
    type === 'TF' ? (changes.trueFalseAnswer ?? question.true_false_answer ?? false) : question.true_false_answer;

  await sql.begin(async (tx) => {
    const { number } = changes;

    if (number !== undefined && number !== question.number) {
      // Out of the way first, so the shift doesn't collide with it.
      await tx`UPDATE questions SET number = 0 WHERE id = ${question.id}`;

      if (number < question.number) {
        await shiftNumbers(tx, question.event_id, number, question.number - 1, 1);
      } else {
        await shiftNumbers(tx, question.event_id, question.number + 1, number, -1);
      }
    }

    await tx`
      UPDATE questions
      SET number = ${number ?? question.number},
          type = ${type},
          max_points = ${changes.maxPoints ?? question.max_points},
          seconds = ${changes.seconds ?? question.seconds},
          true_false_answer = ${trueFalseAnswer}
      WHERE id = ${question.id}
    `;

    // Its slides move with it (#25), so the slides' order may change.
    if (number !== undefined && number !== question.number) {
      await renumberSlides(tx, question.event_id);
    }

    // A question that becomes FB is worth its blanks.
    await syncBlankPoints({ questionId: question.id }, tx);
    // A new TF answer, type or points changes the automatic grades (#64).
    await regradeAnswers(question.id, tx);
  });
}

// Deletes the question and moves the later ones up one. Its slides (#25) go before the next question.
export async function deleteQuestion(question: Question) {
  await sql.begin(async (tx) => {
    await reanchorSlides(tx, question.event_id, question);
    await tx`DELETE FROM questions WHERE id = ${question.id}`;
    await shiftNumbers(tx, question.event_id, question.number + 1, Number.MAX_SAFE_INTEGER, -1);
  });
}

// The translation with its question's event, type and number, or null.
export async function getTranslationWithQuestion(translationId: string) {
  const rows: (Translation & { event_id: string; type: QuestionType; number: number })[] = await sql`
    SELECT t.id, t.prompt, t.answer, t.clarification, t.language_id, t.question_id, q.event_id, q.type, q.number
    FROM translations t
    JOIN questions q ON q.id = t.question_id
    WHERE t.id = ${translationId}
  `;

  return rows[0] ?? null;
}

export async function addTranslation(translation: {
  questionId: string;
  languageId: string;
  prompt: string;
  answer: string;
  clarification?: string | null;
}) {
  const id = Bun.randomUUIDv7();

  await sql.begin(async (tx) => {
    await tx`
      INSERT INTO translations (id, prompt, answer, clarification, language_id, question_id)
      VALUES (${id}, ${translation.prompt}, ${translation.answer}, ${translation.clarification ?? null},
        ${translation.languageId}, ${translation.questionId})
    `;
    await syncBlankPoints({ questionId: translation.questionId }, tx);
  });

  return id;
}

export async function updateTranslation(translation: Translation) {
  await sql.begin(async (tx) => {
    await tx`
      UPDATE translations
      SET prompt = ${translation.prompt}, answer = ${translation.answer}, clarification = ${translation.clarification}
      WHERE id = ${translation.id}
    `;
    await syncBlankPoints({ questionId: translation.question_id }, tx);
    // A corrected answer key changes the automatic grades (#64).
    await regradeAnswers(translation.question_id, tx);
  });
}

export async function deleteTranslation(translation: Pick<Translation, 'id' | 'question_id'>) {
  await sql.begin(async (tx) => {
    await tx`DELETE FROM translations WHERE id = ${translation.id}`;
    await syncBlankPoints({ questionId: translation.question_id }, tx);
  });
}

// Used by the live run. Not yet scoped to an event: #43 adds that for the WebSocket writes.
// Returns false when the event has no such question.
export async function setQuestionLocked(eventId: string, questionId: string, locked: boolean) {
  const rows = await sql`
    UPDATE questions SET locked = ${locked} WHERE id = ${questionId} AND event_id = ${eventId} RETURNING id
  `;

  return rows.length > 0;
}

// The question's translation in a language, with the language code and the answer key to grade against
// ("true"/"false" for a TF question, whose answer is on the question).
export async function getTranslation(questionId: string, languageId: string) {
  const rows: { id: string; language_code: string; answer_key: string }[] = await sql`
    SELECT tr.id, l.code AS language_code,
      CASE WHEN q.type = 'TF' THEN q.true_false_answer::text ELSE tr.answer END AS answer_key
    FROM translations tr
    JOIN languages l ON tr.language_id = l.id
    JOIN questions q ON q.id = tr.question_id
    WHERE tr.question_id = ${questionId} AND tr.language_id = ${languageId}
  `;

  return rows[0] ?? null;
}
