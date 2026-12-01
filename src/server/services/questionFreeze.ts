// The question freeze (#95): once teams answer, the question set stays as they saw it, so answers and results
// stay trustworthy. Callers check permissions (owners and admins) first.
//
// - A question is answered when any team has a row in `answers` for it (even a blank answer). Its prompt, type,
//   points, timer, clarifications and translations are locked.
// - Its answer key (the True/False answer, Fill in the blank parts, a Points question's answer text) can still be
//   corrected, in any run status, until it's graded; the correction regrades the automatic points (#64).
// - Graded: a person graded any of its answers (#106: `answers.graded_at`, set by giving points or Mark graded).
// - Questions nobody answered stay editable in every run status.
// - Adding, deleting and moving questions follow the event file import's rule (`importLock`): not while the run
//   is in progress or paused, and not once the event has any answers.
import { importLock } from '@/server/services/runs';
import { sql } from 'bun';

export interface AnswerState {
  answered: boolean;
  graded: boolean;
}

// What a change touches: the question's content, or only its answer key.
export type EditKind = 'content' | 'key';

// Why the change is refused, or null when it's allowed.
export function editRefusal(number: number, state: AnswerState, kinds: readonly EditKind[]): string | null {
  if (!state.answered) {
    return null;
  }

  if (kinds.includes('content')) {
    return (
      `Teams have answered question ${number}, so only its answer key can be corrected. ` +
      'Erase its answers to change the rest.'
    );
  }

  if (kinds.includes('key') && state.graded) {
    return (
      `Question ${number} has been graded, so its answer key can’t change. ` +
      'Clear its grades, correct the key, then grade it again.'
    );
  }

  return null;
}

export interface StructureLock {
  runInProgress: boolean;
  answerCount: number;
}

// Why questions can't be added, deleted or moved, or null when they can.
export function structureRefusal(lock: StructureLock): string | null {
  if (lock.runInProgress) {
    return 'The event is running, so questions can’t be added, deleted or moved. Unanswered questions can still be edited.';
  }

  if (lock.answerCount > 0) {
    return (
      'Teams have answered, so questions can’t be added, deleted or moved. ' +
      'To change the question list, erase all answers on the Run page first.'
    );
  }

  return null;
}

export function structureLock(eventId: string): Promise<StructureLock> {
  return importLock(eventId);
}

// Whether the question has answers and whether any of them was graded.
export async function answerState(questionId: string): Promise<AnswerState> {
  const rows: AnswerState[] = await sql`
    SELECT EXISTS (SELECT 1 FROM answers WHERE question_id = q.id) AS answered,
      EXISTS (SELECT 1 FROM answers WHERE question_id = q.id AND graded_at IS NOT NULL) AS graded
    FROM questions q
    WHERE q.id = ${questionId}
  `;

  return rows[0] ?? { answered: false, graded: false };
}

// The Questions page's view of a question (#106): its answer state, whether every answer is graded, who graded
// them (in the order they started; null for unknown) and when the last one was.
export interface QuestionGrading extends AnswerState {
  // How many teams answered (#96: Clear answers says how many go).
  answerCount: number;
  fullyGraded: boolean;
  graders: (string | null)[];
  lastGradedAt: Date | null;
}

export const NOT_ANSWERED: QuestionGrading = {
  answered: false,
  graded: false,
  answerCount: 0,
  fullyGraded: false,
  graders: [],
  lastGradedAt: null
};

// The same for every question of the event, by question id (the Questions page).
export async function answerStates(eventId: string): Promise<Record<string, QuestionGrading>> {
  const rows: {
    id: string;
    answers: number;
    graded_answers: number;
    graders: (string | null)[] | null;
    last_graded_at: Date | null;
  }[] = await sql`
    SELECT q.id,
      (SELECT count(*)::int FROM answers WHERE question_id = q.id) AS answers,
      (SELECT count(*)::int FROM answers WHERE question_id = q.id AND graded_at IS NOT NULL) AS graded_answers,
      (SELECT max(graded_at) FROM answers WHERE question_id = q.id) AS last_graded_at,
      (
        SELECT array_agg(name ORDER BY first_at) FROM (
          SELECT NULLIF(trim(g.first_name || ' ' || g.last_name), '') AS name, min(a.graded_at) AS first_at
          FROM answers a
          LEFT JOIN users g ON g.id = a.graded_by
          WHERE a.question_id = q.id AND a.graded_at IS NOT NULL
          GROUP BY a.graded_by, g.first_name, g.last_name
        ) graders
      ) AS graders
    FROM questions q
    WHERE q.event_id = ${eventId}
  `;

  return Object.fromEntries(
    rows.map((row) => [
      row.id,
      {
        answered: row.answers > 0,
        graded: row.graded_answers > 0,
        answerCount: row.answers,
        fullyGraded: row.answers > 0 && row.graded_answers === row.answers,
        graders: row.graders ?? [],
        lastGradedAt: row.last_graded_at
      }
    ])
  );
}
