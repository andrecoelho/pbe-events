// An event's run: status, settings (#23) and the item on screen.
import { resetAway } from '@/server/services/away';
import { readRunSettings, type RunSettings } from '@/runSettings';
import type { ActiveItem } from '@/types';
import { withAnswers } from '@/server/services/answers';
import { sql } from 'bun';

import type { RunStatus } from '@/types';

export type { RunStatus };

export interface Run {
  event_id: string;
  event_name: string;
  status: RunStatus;
  settings: RunSettings;
  active_item: ActiveItem | null;
  pause: StoredPause;
}

// The paused run's own state (#25), kept across restarts: the pause message's countdown and whether the pause slide
// on screen was replaced by the message. Both are cleared when the run resumes.
export type StoredPause = { endsAt: number | null; pausedMs: number | null; replaced: boolean };

export const NO_PAUSE: StoredPause = { endsAt: null, pausedMs: null, replaced: false };

export async function getRun(eventId: string): Promise<Run | null> {
  const rows: Run[] = await sql`
    SELECT runs.event_id, events.name AS event_name, runs.status, runs.settings, runs.active_item, runs.pause
    FROM runs
    JOIN events ON events.id = runs.event_id
    WHERE runs.event_id = ${eventId}
  `;

  const run = rows[0];

  if (!run) {
    return null;
  }

  // Answers aren't stored in the active item (#54): they come from the answers table.
  return {
    ...run,
    settings: readRunSettings(run.settings),
    pause: { ...NO_PAUSE, ...(run.pause as Partial<StoredPause> | null) },
    active_item: await withAnswers(eventId, run.active_item)
  };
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

export async function savePause(eventId: string, pause: StoredPause) {
  await sql`UPDATE runs SET pause = ${pause}::jsonb WHERE event_id = ${eventId}`;
}

// Saves the run's settings (#23), already validated, whole.
export async function saveRunSettings(eventId: string, settings: RunSettings) {
  await sql`UPDATE runs SET settings = ${settings}::jsonb WHERE event_id = ${eventId}`;
}

// Locks every question of the event that has answers (Complete, #23: with auto-lock off, judges would otherwise have
// nothing to grade). Returns the ids it locked.
export async function lockAnsweredQuestions(eventId: string): Promise<string[]> {
  const rows: { id: string }[] = await sql`
    UPDATE questions SET locked = true
    WHERE event_id = ${eventId} AND NOT locked AND EXISTS (SELECT 1 FROM answers WHERE question_id = questions.id)
    RETURNING id
  `;

  return rows.map((row) => row.id);
}

// Languages are locked while teams are answering (#12): from the run's start until it's completed or reset. Paused
// still counts, since the event picks up where it left off with the same questions and saved answers.
export const QUESTIONS_LOCKED_STATUSES: readonly RunStatus[] = ['in_progress', 'paused'];

export async function questionsLocked(eventId: string): Promise<boolean> {
  const rows: { status: RunStatus }[] = await sql`SELECT status FROM runs WHERE event_id = ${eventId}`;
  return rows[0] !== undefined && QUESTIONS_LOCKED_STATUSES.includes(rows[0].status);
}

// What blocks an event file import, and adding, deleting or moving questions (#95, services/questionFreeze.ts): a
// run in progress (or paused), or any recorded answers, which those changes could orphan or erase.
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

// Erases every answer (and grade), unlocks every question and sets every team's time away back to 0 (#97), clearing
// its log and deductions (#108), keeping the run's status. Callers make sure the run isn't in progress. Returns how
// many answers it erased and the teams that had time away or a deduction.
export async function resetAnswers(eventId: string) {
  return await sql.begin(async (tx) => {
    const rows = await tx`
      DELETE FROM answers WHERE question_id IN (SELECT id FROM questions WHERE event_id = ${eventId}) RETURNING id
    `;
    await tx`UPDATE questions SET locked = false WHERE event_id = ${eventId}`;
    const awayReset = await resetAway(eventId, tx);

    return { erased: rows.length, awayReset };
  });
}

// Opens every question for answers again, keeping the answers and their grades (#26): another group of teams can
// answer the same questions and be graded with the first. Their new answers have no grader yet, so the questions
// aren't fully graded until a judge grades them (#106). Callers make sure the run isn't in progress. Returns how many
// questions it unlocked.
export async function unlockAllQuestions(eventId: string) {
  const rows = await sql`
    UPDATE questions SET locked = false
    WHERE event_id = ${eventId} AND locked
    RETURNING id
  `;

  return rows.length;
}

// The cookie that holds the presenter code a device joined with (#117), which lets its presenter screen connect.
export const PRESENTER_CODE_COOKIE = 'presenterCode';

// The event's presenter code (#117), as stored ('K7P4QX'), or null when the event has no run.
export async function getPresenterCode(eventId: string) {
  const rows: { presenter_code: string }[] = await sql`SELECT presenter_code FROM runs WHERE event_id = ${eventId}`;

  return rows[0]?.presenter_code ?? null;
}

// The event whose presenter code this is (already normalized), with its name, or null.
export async function getEventByPresenterCode(code: string) {
  const rows: { id: string; name: string }[] = await sql`
    SELECT events.id, events.name FROM runs JOIN events ON events.id = runs.event_id WHERE runs.presenter_code = ${code}
  `;

  return rows[0] ?? null;
}

// Gives the event a new presenter code, so the old code and link stop working. Returns it, or null without a run.
export async function renewPresenterCode(eventId: string) {
  const rows: { presenter_code: string }[] = await sql`
    UPDATE runs SET presenter_code = new_join_code() WHERE event_id = ${eventId} RETURNING presenter_code
  `;

  return rows[0]?.presenter_code ?? null;
}
