// An event's run: status, grace period and the item on screen.
import type { ActiveItem } from '@/types';
import { withAnswers } from '@/server/services/answers';
import { sql } from 'bun';

import type { RunStatus } from '@/types';

export type { RunStatus };

export interface Run {
  event_id: string;
  event_name: string;
  title_remarks: string | null;
  status: RunStatus;
  grace_period: number;
  active_item: ActiveItem | null;
}

export async function getRun(eventId: string): Promise<Run | null> {
  const rows: Run[] = await sql`
    SELECT runs.event_id, events.name AS event_name, events.title_remarks, runs.status, runs.grace_period,
      runs.active_item
    FROM runs
    JOIN events ON events.id = runs.event_id
    WHERE runs.event_id = ${eventId}
  `;

  const run = rows[0];

  if (!run) {
    return null;
  }

  // Answers aren't stored in the active item (#54): they come from the answers table.
  return { ...run, active_item: await withAnswers(eventId, run.active_item) };
}

// Saves the item on screen without its answers, which live in the answers table (#54).
export async function saveActiveItem(eventId: string, activeItem: ActiveItem | null) {
  const stored = activeItem && 'answers' in activeItem ? { ...activeItem, answers: undefined } : activeItem;

  await sql`UPDATE runs SET active_item = ${stored}::jsonb WHERE event_id = ${eventId}`;
}

// Back to `not_started` keeps every answer and lock (#26): unlocking questions and erasing answers are separate
// actions (`unlockAllQuestions`, `resetAnswers`), so a second group of teams can run the same event.
export async function setRunStatus(eventId: string, status: RunStatus) {
  await sql`UPDATE runs SET status = ${status} WHERE event_id = ${eventId}`;
}

export async function setGracePeriod(eventId: string, gracePeriod: number) {
  await sql`UPDATE runs SET grace_period = ${gracePeriod} WHERE event_id = ${eventId}`;
}

// Questions are locked while teams are answering them (#12): from the run's start until it's completed or reset.
// Paused still counts, since the event picks up where it left off with the same questions and saved answers.
export const QUESTIONS_LOCKED_STATUSES: readonly RunStatus[] = ['in_progress', 'paused'];

export async function questionsLocked(eventId: string): Promise<boolean> {
  const rows: { status: RunStatus }[] = await sql`SELECT status FROM runs WHERE event_id = ${eventId}`;
  return rows[0] !== undefined && QUESTIONS_LOCKED_STATUSES.includes(rows[0].status);
}

// What blocks an event file import: a run in progress (or paused), or any recorded answers, which the import's
// changes to questions, languages and teams could orphan or erase. Question edits stay open once a run is over, so
// a corrected answer key can regrade (#64); only the import checks the answers.
export async function importLock(eventId: string, tx: Bun.TransactionSQL | typeof sql = sql) {
  const rows: { status: RunStatus | null; answer_count: number }[] = await tx`
    SELECT (SELECT status FROM runs WHERE event_id = ${eventId}) AS status,
      (SELECT COUNT(*)::int FROM answers a JOIN questions q ON q.id = a.question_id WHERE q.event_id = ${eventId})
        AS answer_count
  `;
  const status = rows[0]?.status ?? null;

  return {
    runInProgress: status !== null && QUESTIONS_LOCKED_STATUSES.includes(status),
    answerCount: rows[0]?.answer_count ?? 0
  };
}

// Erases every answer (and grade) and unlocks every question, keeping the run's status. Callers make sure the run
// isn't in progress. Returns how many answers it erased.
export async function resetAnswers(eventId: string) {
  return await sql.begin(async (tx) => {
    const rows = await tx`
      DELETE FROM answers WHERE question_id IN (SELECT id FROM questions WHERE event_id = ${eventId}) RETURNING id
    `;
    await tx`UPDATE questions SET locked = false, graded = false WHERE event_id = ${eventId}`;

    return rows.length;
  });
}

// Opens every question for answers again and clears its graded mark, keeping the answers (#26): another group of
// teams can answer the same questions and be graded with the first. Callers make sure the run isn't in progress.
// Returns how many questions it unlocked.
export async function unlockAllQuestions(eventId: string) {
  const rows = await sql`
    UPDATE questions SET locked = false, graded = false
    WHERE event_id = ${eventId} AND (locked OR graded)
    RETURNING id
  `;

  return rows.length;
}
