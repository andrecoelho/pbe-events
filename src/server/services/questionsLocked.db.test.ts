// Questions are locked while the event's run is in progress or paused (#12). Needs a local database
// (src/server/testing/localDatabase.ts).
import { questionsLocked, setRunStatus, type RunStatus } from '@/server/services/runs';
import { afterEach, describe, expect, test } from 'bun:test';
import { sql } from 'bun';
import { hasLocalDatabase } from '@/server/testing/localDatabase';

const events: string[] = [];

afterEach(async () => {
  for (const eventId of events.splice(0)) {
    await sql`DELETE FROM events WHERE id = ${eventId}`;
  }
});

describe.skipIf(!hasLocalDatabase)('questionsLocked', () => {
  test('locks while the run is in progress or paused', async () => {
    const eventId = `test-locked-${Bun.randomUUIDv7()}`;
    events.push(eventId);

    await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Locked questions test')`;
    await sql`INSERT INTO runs (event_id, status, grace_period) VALUES (${eventId}, 'not_started', 2)`;

    const lockedBy: Partial<Record<RunStatus, boolean>> = {};

    for (const status of ['not_started', 'in_progress', 'paused', 'completed'] as const) {
      await setRunStatus(eventId, status);
      lockedBy[status] = await questionsLocked(eventId);
    }

    expect(lockedBy).toEqual({ not_started: false, in_progress: true, paused: true, completed: false });
  });

  test('an event with no run is not locked', async () => {
    expect(await questionsLocked(`test-locked-missing-${Bun.randomUUIDv7()}`)).toBe(false);
  });
});
