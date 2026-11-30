// Questions and their translations. Callers check permissions first.
import type { LanguageDefinition, QuestionImport, QuestionTranslation } from '@/server/questionsFile';
import { fillInTheBlankPoints } from '@/fillInTheBlank';
import { badRequest, conflict } from '@/server/http/route';
import { regradeAnswers } from '@/server/services/answers';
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

// Adds a question at the end, or at `insertBefore`, moving the later questions down one.
export async function createQuestion(
  eventId: string,
  question: { type: QuestionType; maxPoints: number; seconds: number; insertBefore?: number }
) {
  const id = Bun.randomUUIDv7();
  // A new TF question starts as False.
  const trueFalseAnswer = question.type === 'TF' ? false : null;
  // A new FB question has no prompt yet, so no blanks: 1 point until it has some (#63).
  const maxPoints = question.type === 'FB' ? 1 : question.maxPoints;

  const number = await sql.begin(async (tx) => {
    let newNumber: number;

    if (question.insertBefore !== undefined) {
      newNumber = question.insertBefore;
      await shiftNumbers(tx, eventId, newNumber, Number.MAX_SAFE_INTEGER, 1);
    } else {
      const rows: { max_number: number | null }[] = await tx`
        SELECT MAX(number) AS max_number FROM questions WHERE event_id = ${eventId}
      `;
      newNumber = (rows[0]?.max_number ?? 0) + 1;
    }

    await tx`
      INSERT INTO questions (id, number, type, max_points, seconds, true_false_answer, event_id)
      VALUES (${id}, ${newNumber}, ${question.type}, ${maxPoints}, ${question.seconds}, ${trueFalseAnswer},
        ${eventId})
    `;

    return newNumber;
  });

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

    // A question that becomes FB is worth its blanks.
    await syncBlankPoints({ questionId: question.id }, tx);
    // A new TF answer, type or points changes the automatic grades (#64).
    await regradeAnswers(question.id, tx);
  });
}

// Deletes the question and moves the later ones up one.
export async function deleteQuestion(question: Question) {
  await sql.begin(async (tx) => {
    await tx`DELETE FROM questions WHERE id = ${question.id}`;
    await shiftNumbers(tx, question.event_id, question.number + 1, Number.MAX_SAFE_INTEGER, -1);
  });
}

export interface ReplaceQuestionsOptions {
  // Code of a file language to move teams to when their language isn't in the file.
  teamLanguage?: string;
  // Per team (by id), the file language to move it to when its language isn't in the file (#88).
  // Wins over teamLanguage; teams not listed fall back to it.
  teamLanguages?: Record<string, string>;
  // Allow erasing the answers (and grades) already recorded for the event's questions.
  deleteAnswers?: boolean;
}

// A language the file leaves out while teams still use it.
export interface MissingLanguage {
  code: string;
  name: string;
  teamCount: number;
  // The teams still waiting for a language, by number.
  teams: { id: string; number: number; name: string }[];
}

// Replaces the event's questions with the file's, all or nothing. Languages are matched by code:
// existing ones keep their id (so teams keep them) and take the file's name, new ones are added, and
// ones the file leaves out are deleted. Throws a 409 when that would strand teams on a deleted
// language or erase recorded answers, unless the options say how to resolve it.
export async function replaceQuestions(
  eventId: string,
  languages: LanguageDefinition[],
  questions: QuestionImport[],
  options: ReplaceQuestionsOptions = {}
) {
  const fileCodes = new Set(languages.map((language) => language.code));

  for (const code of [options.teamLanguage, ...Object.values(options.teamLanguages ?? {})]) {
    if (code !== undefined && !fileCodes.has(code)) {
      throw badRequest(`Language "${code}" is not in the file`);
    }
  }

  // Where a team on a dropped language goes, if the options say.
  const targetFor = (teamId: string) => options.teamLanguages?.[teamId] ?? options.teamLanguage;

  await sql.begin(async (tx) => {
    // Lock the event's languages so teams can't be moved onto one mid-import.
    const existing: { id: string; code: string; name: string }[] = await tx`
      SELECT id, code, name FROM languages WHERE event_id = ${eventId} ORDER BY code FOR UPDATE
    `;
    const dropped = existing.filter((language) => !fileCodes.has(language.code));
    const droppedIds = dropped.map((language) => language.id);
    const strandedTeams: { id: string; number: number; name: string; language_id: string }[] =
      droppedIds.length === 0
        ? []
        : await tx`
            SELECT id, number, name, language_id FROM teams
            WHERE event_id = ${eventId} AND language_id IN ${sql(droppedIds)}
            ORDER BY number
          `;
    const unresolvedTeams = strandedTeams.filter((team) => targetFor(team.id) === undefined);
    const missingLanguages: MissingLanguage[] = dropped
      .map((language) => {
        const teams = unresolvedTeams
          .filter((team) => team.language_id === language.id)
          .map((team) => ({ id: team.id, number: team.number, name: team.name }));

        return { code: language.code, name: language.name, teamCount: teams.length, teams };
      })
      .filter((language) => language.teamCount > 0);
    const answerRows: { count: number }[] = await tx`
      SELECT COUNT(*)::int AS count FROM answers a JOIN questions q ON q.id = a.question_id WHERE q.event_id = ${eventId}
    `;
    const answerCount = answerRows[0]?.count ?? 0;

    const languagesUnresolved = missingLanguages.length > 0;
    const answersUnresolved = answerCount > 0 && !options.deleteAnswers;

    if (languagesUnresolved || answersUnresolved) {
      const reasons = [
        languagesUnresolved &&
          `teams use ${missingLanguages.map((language) => `${language.name} (${language.code})`).join(', ')}, which the file leaves out`,
        answersUnresolved && `importing would erase ${answerCount} recorded answer${answerCount === 1 ? '' : 's'}`
      ].filter(Boolean);

      throw conflict(`Can't import yet: ${reasons.join('; ')}.`, {
        missingLanguages: languagesUnresolved ? missingLanguages : [],
        answerCount: answersUnresolved ? answerCount : 0,
        fileLanguages: languages
      });
    }

    const languageIds = new Map<string, string>();
    const existingByCode = new Map(existing.map((language) => [language.code, language]));

    for (const language of languages) {
      const current = existingByCode.get(language.code);

      if (current) {
        if (current.name !== language.name) {
          await tx`UPDATE languages SET name = ${language.name} WHERE id = ${current.id}`;
        }

        languageIds.set(language.code, current.id);
      } else {
        const id = Bun.randomUUIDv7();
        await tx`INSERT INTO languages (id, code, name, event_id) VALUES (${id}, ${language.code}, ${language.name}, ${eventId})`;
        languageIds.set(language.code, id);
      }
    }

    if (dropped.length > 0) {
      const teamsByTarget = Map.groupBy(strandedTeams, (team) => targetFor(team.id)!);

      for (const [code, teams] of teamsByTarget) {
        await tx`
          UPDATE teams SET language_id = ${languageIds.get(code)!}
          WHERE id IN ${sql(teams.map((team) => team.id))}
        `;
      }

      // Their translations go with them.
      await tx`DELETE FROM languages WHERE id IN ${sql(droppedIds)}`;
    }

    // Deleting the questions also deletes their translations and answers.
    await tx`DELETE FROM questions WHERE event_id = ${eventId}`;

    for (const [index, question] of questions.entries()) {
      const questionId = Bun.randomUUIDv7();

      await tx`
        INSERT INTO questions (id, number, type, max_points, seconds, true_false_answer, event_id)
        VALUES (${questionId}, ${index + 1}, ${question.type}, ${question.maxPoints}, ${question.seconds},
          ${question.type === 'TF' ? question.answer : null}, ${eventId})
      `;

      for (const translation of question.translations) {
        const languageId = languageIds.get(translation.lang);

        if (!languageId) {
          throw new Error(`Language ID not found for code: ${translation.lang}`);
        }

        // A TF question's answer is on the question; validateQuestionsData leaves its translations without one.
        const answer = typeof translation.answer === 'string' ? translation.answer.trim() : '';

        await tx`
          INSERT INTO translations (id, prompt, answer, clarification, language_id, question_id)
          VALUES (${Bun.randomUUIDv7()}, ${translation.prompt.trim()}, ${answer},
            ${translation.clarification ? translation.clarification.trim() : null}, ${languageId}, ${questionId})
        `;
      }
    }
  });
}

// The event's languages and questions in the YAML file's shape. Languages, and each question's translations,
// are in language code order, so exporting the same event gives the same file.
export async function getQuestionsForExport(eventId: string) {
  const languages: { id: string; code: string; name: string }[] = await sql`
    SELECT id, code, name FROM languages WHERE event_id = ${eventId} ORDER BY code
  `;
  const questions: Question[] = await sql`
    SELECT id, number, type, max_points, seconds, true_false_answer, event_id
    FROM questions WHERE event_id = ${eventId} ORDER BY number
  `;
  const translations: (Translation & { language_id: string })[] = await sql`
    SELECT t.id, t.prompt, t.answer, t.clarification, t.language_id, t.question_id
    FROM translations t
    JOIN questions q ON q.id = t.question_id
    JOIN languages l ON l.id = t.language_id
    WHERE q.event_id = ${eventId}
    ORDER BY l.code
  `;

  const codes = new Map(languages.map((language) => [language.id, language.code]));

  return {
    languages: languages.map(({ code, name }) => ({ code, name })),
    questions: questions.map((question): QuestionImport => ({
      type: question.type,
      // TF questions have one answer, so it comes before the translations; the others have one per translation.
      ...(question.type === 'TF' ? { answer: question.true_false_answer ?? false } : {}),
      maxPoints: question.max_points,
      seconds: question.seconds,
      translations: translations
        .filter((t) => t.question_id === question.id)
        .map((t) => {
          const lang = codes.get(t.language_id);

          if (!lang) {
            throw new Error(`Language code not found for languageId: ${t.language_id}`);
          }

          const translation: QuestionTranslation = { lang, prompt: t.prompt };

          if (question.type !== 'TF') {
            translation.answer = t.answer;
          }

          if (t.clarification) {
            translation.clarification = t.clarification;
          }

          return translation;
        })
    }))
  };
}

// The translation with its question's event and type, or null.
export async function getTranslationWithQuestion(translationId: string) {
  const rows: (Translation & { event_id: string; type: QuestionType })[] = await sql`
    SELECT t.id, t.prompt, t.answer, t.clarification, t.language_id, t.question_id, q.event_id, q.type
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

// Returns false when the event has no such question.
export async function setQuestionGraded(eventId: string, questionId: string, graded: boolean) {
  const rows = await sql`
    UPDATE questions SET graded = ${graded} WHERE id = ${questionId} AND event_id = ${eventId} RETURNING id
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
