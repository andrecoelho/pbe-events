// Starting over is three separate actions (#26): back to the start, unlock all questions, erase all answers.
// Runs only when POSTGRES_URL is a local dev database (`mise run db`); CI has none, so it skips there.
import { resetAnswers, setRunStatus, unlockAllQuestions } from '@/server/services/runs';
import { afterEach, describe, expect, test } from 'bun:test';
import { sql } from 'bun';

function isLocalDatabase() {
  try {
    const url = new URL(process.env.POSTGRES_URL ?? '');
    return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && !['15432', '15433'].includes(url.port);
  } catch {
    return false;
  }
}

const events: string[] = [];

afterEach(async () => {
  for (const eventId of events.splice(0)) {
    await sql`DELETE FROM events WHERE id = ${eventId}`;
  }
});

// A completed run with one locked, graded question and one team's answer.
async function makeCompletedEvent() {
  const eventId = `test-reset-${Bun.randomUUIDv7()}`;
  const id = (name: string) => `${eventId}-${name}`;
  events.push(eventId);

  await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Run reset test')`;
  await sql`INSERT INTO runs (event_id, status, grace_period) VALUES (${eventId}, 'completed', 2)`;
  await sql`INSERT INTO languages (id, code, name, event_id) VALUES (${id('en')}, 'en', 'English', ${eventId})`;
  await sql`INSERT INTO teams (id, number, name, event_id, language_id) VALUES (${id('t')}, 1, 'T', ${eventId}, ${id('en')})`;
  await sql`
    INSERT INTO questions (id, number, type, max_points, seconds, event_id, locked, graded)
    VALUES (${id('q')}, 1, 'P', 4, 30, ${eventId}, true, true)
  `;
  await sql`
    INSERT INTO translations (id, prompt, answer, language_id, question_id)
    VALUES (${id('tr')}, 'P', 'A', ${id('en')}, ${id('q')})
  `;
  await sql`
    INSERT INTO answers (id, answer, question_id, team_id, translation_id)
    VALUES (${id('a')}, 'x', ${id('q')}, ${id('t')}, ${id('tr')})
  `;

  return eventId;
}

async function state(eventId: string) {
  const [row] = await sql`
    SELECT (SELECT status FROM runs WHERE event_id = ${eventId}) AS status,
      (SELECT COUNT(*)::int FROM answers a JOIN questions q ON q.id = a.question_id WHERE q.event_id = ${eventId})
        AS answers,
      (SELECT bool_or(locked) FROM questions WHERE event_id = ${eventId}) AS locked,
      (SELECT bool_or(graded) FROM questions WHERE event_id = ${eventId}) AS graded
  `;

  return row;
}

describe.skipIf(!isLocalDatabase())('run reset actions', () => {
  test('back to start keeps answers, locks and grades', async () => {
    const eventId = await makeCompletedEvent();

    await setRunStatus(eventId, 'not_started');

    expect(await state(eventId)).toEqual({ status: 'not_started', answers: 1, locked: true, graded: true });
  });

  test('unlocking all questions keeps the answers and clears graded', async () => {
    const eventId = await makeCompletedEvent();

    expect(await unlockAllQuestions(eventId)).toBe(1);
    expect(await state(eventId)).toEqual({ status: 'completed', answers: 1, locked: false, graded: false });
    expect(await unlockAllQuestions(eventId)).toBe(0);
  });

  test('erasing all answers also unlocks every question', async () => {
    const eventId = await makeCompletedEvent();

    expect(await resetAnswers(eventId)).toBe(1);
    expect(await state(eventId)).toEqual({ status: 'completed', answers: 0, locked: false, graded: false });
  });
});
