// The question freeze (#95): once teams answer, the question set stays as they saw it, so answers and results
// stay trustworthy. Callers check permissions (owners and admins) first.
//
// - A question is answered when any team has a row in `answers` for it (even a blank answer). Its prompt, type,
//   points, timer, clarifications and translations are locked.
// - Its answer key (the True/False answer, Fill in the blank parts, a Points question's answer text) can still be
//   corrected, in any run status, until it's graded; the correction regrades the automatic points (#64).
// - Graded: the question is marked graded or a judge gave any of its answers points (#106 will record who).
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
      q.graded OR EXISTS (SELECT 1 FROM answers WHERE question_id = q.id AND points_awarded IS NOT NULL) AS graded
    FROM questions q
    WHERE q.id = ${questionId}
  `;

  return rows[0] ?? { answered: false, graded: false };
}

// The same for every question of the event, by question id (the Questions page).
export async function answerStates(eventId: string): Promise<Record<string, AnswerState>> {
  const rows: (AnswerState & { id: string })[] = await sql`
    SELECT q.id, EXISTS (SELECT 1 FROM answers WHERE question_id = q.id) AS answered,
      q.graded OR EXISTS (SELECT 1 FROM answers WHERE question_id = q.id AND points_awarded IS NOT NULL) AS graded
    FROM questions q
    WHERE q.event_id = ${eventId}
  `;

  return Object.fromEntries(rows.map(({ id, ...state }) => [id, state]));
}
