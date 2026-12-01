import { autoGrade } from '@/autoGrade';
import type { ActiveItem, Grader, QuestionType, RunQuestion } from '@/types';
import { sql } from 'bun';

// A grader's name, from `users g`.
const GRADER_NAME = sql`NULLIF(trim(g.first_name || ' ' || g.last_name), '')`;

// An answer's grader columns, as the queries below select them (`LEFT JOIN users g ON g.id = a.graded_by`).
type GraderRow = { graded_at: Date | null; graded_by: string | null; grader_name: string | null };

function toGrader(row: GraderRow): Grader | null {
  return row.graded_at ? { userId: row.graded_by, name: row.grader_name, at: row.graded_at.getTime() } : null;
}

// Every question with its translations and an entry per team (answerText null when the team has not answered),
// or only `questionId` (#95: QUESTION_CHANGED and the live item). Questions with no translation are left out:
// they can't be run.
export async function getQuestionsWithAnswers(eventId: string, questionId?: string): Promise<RunQuestion[]> {
  const only = questionId ?? null;
  const questionsData: {
    id: string;
    number: number;
    type: QuestionType;
    max_points: number;
    seconds: number;
    locked: boolean;
    language_code: string;
    language_name: string;
    prompt: string;
    answer: string;
    clarification: string | null;
  }[] = await sql`
    SELECT q.id, q.number, q.type, q.max_points, q.seconds, q.locked, l.code AS language_code,
      l.name AS language_name, tr.prompt,
      CASE WHEN q.type = 'TF' THEN q.true_false_answer::text ELSE tr.answer END AS answer,
      tr.clarification
    FROM questions q
    JOIN translations tr ON q.id = tr.question_id
    JOIN languages l ON tr.language_id = l.id
    WHERE q.event_id = ${eventId} AND (${only}::text IS NULL OR q.id = ${only})
    ORDER BY q.number, l.code
  `;

  // Every team, with its answer when it has one.
  const answersData: ({
    question_id: string;
    answer_id: string | null;
    answer: string | null;
    challenged: boolean | null;
    language_code: string | null;
    team_id: string;
    team_number: number;
    points_awarded: number | null;
    auto_points_awarded: number | null;
  } & GraderRow)[] = await sql`
    SELECT q.id AS question_id, a.id AS answer_id, a.answer, a.challenged, l.code AS language_code,
      t.id AS team_id, t.number AS team_number, a.points_awarded, a.auto_points_awarded,
      a.graded_at, a.graded_by, ${GRADER_NAME} AS grader_name
    FROM questions q
    CROSS JOIN teams t
    LEFT JOIN answers a ON a.question_id = q.id AND a.team_id = t.id
    LEFT JOIN users g ON g.id = a.graded_by
    LEFT JOIN translations tr ON a.translation_id = tr.id
    LEFT JOIN languages l ON tr.language_id = l.id
    WHERE q.event_id = ${eventId} AND t.event_id = ${eventId} AND (${only}::text IS NULL OR q.id = ${only})
    ORDER BY q.number, t.number
  `;

  const questionsMap = new Map<string, RunQuestion>();

  for (const row of questionsData) {
    let question = questionsMap.get(row.id);

    if (!question) {
      question = {
        id: row.id,
        number: row.number,
        type: row.type,
        maxPoints: row.max_points,
        seconds: row.seconds,
        locked: row.locked,
        translations: [],
        answers: {}
      };
      questionsMap.set(row.id, question);
    }

    question.translations.push({
      languageCode: row.language_code,
      languageName: row.language_name,
      prompt: row.prompt,
      answer: row.answer,
      clarification: row.clarification
    });
  }

  for (const row of answersData) {
    const question = questionsMap.get(row.question_id);

    if (question) {
      question.answers[row.team_id] = {
        answerId: row.answer_id || null,
        answerText: row.answer || null,
        languageCode: row.language_code || null,
        teamId: row.team_id,
        teamNumber: row.team_number,
        points: row.points_awarded,
        autoPoints: row.auto_points_awarded,
        challenged: row.challenged,
        grader: toGrader(row)
      };
    }
  }

  return Array.from(questionsMap.values()).sort((a, b) => a.number - b.number);
}

type QuestionItem = Extract<ActiveItem, { type: 'question'; phase: 'prompt' | 'answer' }>;

// Every team's answer to one question (#54), keyed by team id, as the live run shows them: a team that hasn't
// answered has answerId null. The answers table is the source of truth; the run's active item holds a copy
// only in memory.
export async function getQuestionAnswers(eventId: string, questionId: string): Promise<QuestionItem['answers']> {
  const rows: ({
    team_id: string;
    team_number: number;
    answer_id: string | null;
    answer: string | null;
    language_code: string | null;
    points_awarded: number | null;
    auto_points_awarded: number | null;
    challenged: boolean | null;
  } & GraderRow)[] = await sql`
    SELECT t.id AS team_id, t.number AS team_number, a.id AS answer_id, a.answer, l.code AS language_code,
      a.points_awarded, a.auto_points_awarded, a.challenged, a.graded_at, a.graded_by, ${GRADER_NAME} AS grader_name
    FROM teams t
    LEFT JOIN answers a ON a.team_id = t.id AND a.question_id = ${questionId}
    LEFT JOIN users g ON g.id = a.graded_by
    LEFT JOIN translations tr ON tr.id = a.translation_id
    LEFT JOIN languages l ON l.id = tr.language_id
    WHERE t.event_id = ${eventId}
    ORDER BY t.number
  `;

  return Object.fromEntries(
    rows.map((row) => [
      row.team_id,
      {
        answerId: row.answer_id,
        answerText: row.answer,
        languageCode: row.language_code,
        teamId: row.team_id,
        teamNumber: row.team_number,
        points: row.points_awarded,
        autoPoints: row.auto_points_awarded,
        challenged: row.challenged,
        grader: toGrader(row)
      }
    ])
  );
}

// The item with its answers read from the answers table, when it's a question taking or showing answers.
export async function withAnswers<T extends ActiveItem | null>(eventId: string, item: T): Promise<T> {
  if (item?.type === 'question' && item.phase !== 'reading') {
    return { ...item, answers: await getQuestionAnswers(eventId, item.id) };
  }

  return item;
}

// `autoPoints` is the automatic grade (#64, src/autoGrade.ts), null for Points questions.
export async function saveAnswer(answer: {
  questionId: string;
  teamId: string;
  translationId: string;
  text: string;
  autoPoints: number | null;
}) {
  // A new answer replaces the team's earlier one and clears its grading (points and grader) and challenge.
  const rows: { id: string }[] = await sql`
    INSERT INTO answers (id, answer, question_id, team_id, translation_id, auto_points_awarded, created_at, updated_at)
    VALUES (${Bun.randomUUIDv7()}, ${answer.text}, ${answer.questionId}, ${answer.teamId}, ${answer.translationId},
      ${answer.autoPoints}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT (question_id, team_id)
    DO UPDATE SET answer = EXCLUDED.answer, points_awarded = NULL, auto_points_awarded = EXCLUDED.auto_points_awarded,
      graded_by = NULL, graded_at = NULL, challenged = false, updated_at = CURRENT_TIMESTAMP
    RETURNING id
  `;

  return rows[0]!.id;
}

// Grades the question's saved answers again (#64), after its answer key, type or points change. Judges' points
// are left alone: they always win.
export async function regradeAnswers(questionId: string, tx: Bun.TransactionSQL | typeof sql = sql) {
  const rows: {
    id: string;
    answer: string;
    auto_points_awarded: number | null;
    type: QuestionType;
    max_points: number;
    key: string;
  }[] = await tx`
      SELECT a.id, a.answer, a.auto_points_awarded, q.type, q.max_points,
        CASE WHEN q.type = 'TF' THEN q.true_false_answer::text ELSE tr.answer END AS key
      FROM answers a
      JOIN questions q ON q.id = a.question_id
      JOIN translations tr ON tr.id = a.translation_id
      WHERE a.question_id = ${questionId}
    `;

  for (const row of rows) {
    const { points } = autoGrade(row.type, row.key ?? '', row.answer, row.max_points);

    if (points !== row.auto_points_awarded) {
      await tx`UPDATE answers SET auto_points_awarded = ${points} WHERE id = ${row.id}`;
    }
  }
}

export async function setAnswerChallenged(eventId: string, answerId: string, challenged: boolean) {
  await sql`
    UPDATE answers a SET challenged = ${challenged}
    FROM questions q
    WHERE a.id = ${answerId} AND q.id = a.question_id AND q.event_id = ${eventId}
  `;
}

// A person gives or changes a team's points (#106), recording them as its grader; clearing the points (null) leaves
// the answer ungraded again. Returns the answer's question and team and its grader, or null when the event has no
// such answer.
export async function setAnswerPoints(eventId: string, answerId: string, points: number | null, userId: string) {
  const rows: ({ question_id: string; team_id: string } & GraderRow)[] = await sql`
    WITH updated AS (
      UPDATE answers a
      SET points_awarded = ${points},
        graded_by = CASE WHEN ${points}::int IS NULL THEN NULL ELSE ${userId} END,
        graded_at = CASE WHEN ${points}::int IS NULL THEN NULL ELSE CURRENT_TIMESTAMP END
      FROM questions q
      WHERE a.id = ${answerId} AND q.id = a.question_id AND q.event_id = ${eventId}
      RETURNING a.question_id, a.team_id, a.graded_at, a.graded_by
    )
    SELECT u.question_id, u.team_id, u.graded_at, u.graded_by, ${GRADER_NAME} AS grader_name
    FROM updated u
    LEFT JOIN users g ON g.id = u.graded_by
  `;
  const row = rows[0];

  return row ? { questionId: row.question_id, teamId: row.team_id, grader: toGrader(row) } : null;
}

// Marks a question graded (#106): records the person as the grader of these answers to it (the ones they were
// shown) that have none yet, automatic points included. Returns the answers it graded and their grader, or null
// when the event has no such question.
export async function markAnswersGraded(eventId: string, questionId: string, answerIds: string[], userId: string) {
  return await sql.begin(async (tx) => {
    const questions = await tx`SELECT 1 FROM questions WHERE id = ${questionId} AND event_id = ${eventId}`;

    if (questions.length === 0) {
      return null;
    }

    const rows: { id: string; graded_at: Date }[] =
      answerIds.length === 0
        ? []
        : await tx`
            UPDATE answers SET graded_by = ${userId}, graded_at = CURRENT_TIMESTAMP
            WHERE question_id = ${questionId} AND id IN ${tx(answerIds)} AND graded_at IS NULL
            RETURNING id, graded_at
          `;
    const users: { name: string }[] = await tx`SELECT ${GRADER_NAME} AS name FROM users g WHERE g.id = ${userId}`;
    const at = rows[0]?.graded_at.getTime() ?? Date.now();

    return {
      answerIds: rows.map((row) => row.id),
      grader: { userId, name: users[0]?.name ?? null, at } satisfies Grader
    };
  });
}

// Clears a question's grades (#96): every judge's points and grader on its answers go, so judges grade it again and
// its key can be corrected (#95). The answers and their automatic points stay. Returns how many answers had a grade
// to clear, or null when the event has no such question.
export async function clearQuestionGrades(eventId: string, questionId: string) {
  return await sql.begin(async (tx) => {
    const questions = await tx`SELECT 1 FROM questions WHERE id = ${questionId} AND event_id = ${eventId}`;

    if (questions.length === 0) {
      return null;
    }

    const rows = await tx`
      UPDATE answers SET points_awarded = NULL, graded_by = NULL, graded_at = NULL
      WHERE question_id = ${questionId} AND (points_awarded IS NOT NULL OR graded_at IS NOT NULL)
      RETURNING id
    `;

    return rows.length;
  });
}

// Deletes a question's answers (#96), their grades with them, so it can be edited again (#95) and answered afresh.
// Its lock stays as it is. Returns how many answers it deleted, or null when the event has no such question.
export async function clearQuestionAnswers(eventId: string, questionId: string) {
  return await sql.begin(async (tx) => {
    const questions = await tx`SELECT 1 FROM questions WHERE id = ${questionId} AND event_id = ${eventId}`;

    if (questions.length === 0) {
      return null;
    }

    const rows = await tx`DELETE FROM answers WHERE question_id = ${questionId} RETURNING id`;

    return rows.length;
  });
}
