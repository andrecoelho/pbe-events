// Team join codes and device tokens (#44) against a real database. Needs a local database
// (src/server/testing/localDatabase.ts).
import {
  addTeam,
  checkTeamNumber,
  claimTeamDevice,
  getTeam,
  getTeamByDeviceToken,
  getTeamByJoinCode,
  listTeams,
  newDeviceToken,
  renewJoinCode,
  saveTeams,
  updateTeam
} from '@/server/services/teams';
import { HttpError } from '@/server/http/route';
import { setRunStatus } from '@/server/services/runs';
import { normalizeJoinCode } from '@/joinCode';
import { afterEach, describe, expect, test } from 'bun:test';
import { sql } from 'bun';
import { hasLocalDatabase } from '@/server/testing/localDatabase';

const events: string[] = [];

async function makeTeam() {
  const eventId = `test-join-${Bun.randomUUIDv7()}`;
  events.push(eventId);

  await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Join test')`;
  await sql`INSERT INTO languages (id, code, name, event_id) VALUES (${`${eventId}-en`}, 'en', 'English', ${eventId})`;

  const team = await addTeam(eventId, 'Eagles', `${eventId}-en`);

  return { eventId, ...team };
}

afterEach(async () => {
  for (const eventId of events.splice(0)) {
    await sql`DELETE FROM events WHERE id = ${eventId}`;
  }
});

describe.skipIf(!hasLocalDatabase)('team join codes', () => {
  test('every new team gets a valid, distinct code', async () => {
    const a = await makeTeam();
    const b = await makeTeam();

    expect(normalizeJoinCode(a.joinCode)).toBe(a.joinCode);
    expect(a.joinCode).not.toBe(b.joinCode);
    expect((await getTeamByJoinCode(a.joinCode))?.id).toBe(a.id);
  });

  test('a device that claims a team takes it from the one that held it (#110)', async () => {
    const { eventId, id } = await makeTeam();
    const first = newDeviceToken();
    const second = newDeviceToken();

    expect(await getTeamByDeviceToken(first)).toBeNull();
    expect(await claimTeamDevice(id, first)).toBe(true);
    expect((await getTeamByDeviceToken(first))?.id).toBe(id);
    expect((await getTeam(eventId, id))?.has_device).toBe(true);

    expect(await claimTeamDevice(id, second)).toBe(true);
    expect(await getTeamByDeviceToken(first)).toBeNull();
    expect((await getTeamByDeviceToken(second))?.id).toBe(id);

    expect(await claimTeamDevice('not-a-team', first)).toBe(false);
  });

  test('a new code replaces the old one and keeps the device', async () => {
    const { eventId, id, joinCode } = await makeTeam();
    const token = newDeviceToken();
    await claimTeamDevice(id, token);

    expect(await renewJoinCode('another-event', id)).toBeNull();

    const renewed = await renewJoinCode(eventId, id);

    expect(renewed).not.toBe(joinCode);
    expect(await getTeamByJoinCode(joinCode)).toBeNull();
    expect((await getTeamByJoinCode(renewed!))?.id).toBe(id);
    expect((await getTeamByDeviceToken(token))?.id).toBe(id);
  });

  test('the database keeps only a hash of the token', async () => {
    const { id } = await makeTeam();
    const token = newDeviceToken();
    await claimTeamDevice(id, token);

    const [row] = await sql`SELECT device_token_hash FROM teams WHERE id = ${id}`;

    expect(row.device_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.device_token_hash).not.toContain(token);
  });
});

// Saving a block pasted into the teams table (#67).
async function makeEvent() {
  const eventId = `test-teams-${Bun.randomUUIDv7()}`;
  events.push(eventId);
  await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Teams test')`;
  const en = Bun.randomUUIDv7();
  const es = Bun.randomUUIDv7();
  await sql`INSERT INTO languages (id, code, name, event_id) VALUES (${en}, 'en', 'English', ${eventId}), (${es}, 'es', 'Spanish', ${eventId})`;

  return { eventId, en, es };
}

describe.skipIf(!hasLocalDatabase)('saveTeams', () => {
  test('swaps names, changes languages and adds numbered teams in one go', async () => {
    const { eventId, en, es } = await makeEvent();
    const eagles = await addTeam(eventId, 'Eagles', en);
    const lions = await addTeam(eventId, 'Lions', en);

    await saveTeams(eventId, [
      { id: eagles.id, name: 'Lions' },
      { id: lions.id, name: 'Eagles', languageId: es },
      { name: 'Owls', languageId: en },
      { name: 'Bears', languageId: es }
    ]);

    const teams = await listTeams(eventId);

    expect(teams.map((t) => [t.number, t.name, t.language_id])).toEqual([
      [1, 'Lions', en],
      [2, 'Eagles', es],
      [3, 'Owls', en],
      [4, 'Bears', es]
    ]);
    expect(new Set(teams.map((t) => t.join_code)).size).toBe(4);
  });

  test('saves nothing when one change fails', async () => {
    const { eventId, en } = await makeEvent();
    await addTeam(eventId, 'Eagles', en);

    await expect(
      saveTeams(eventId, [
        { name: 'Owls', languageId: en },
        { name: 'Eagles', languageId: en }
      ])
    ).rejects.toThrow();

    expect((await listTeams(eventId)).map((t) => t.name)).toEqual(['Eagles']);
  });
});

describe.skipIf(!hasLocalDatabase)('moving a team to another number (#105)', () => {
  async function fiveTeams() {
    const { eventId, en } = await makeEvent();
    const teams = [];

    for (const name of ['A', 'B', 'C', 'D', 'E']) {
      teams.push({ ...(await addTeam(eventId, name, en)), name });
    }

    return { eventId, en, teams };
  }

  const order = async (eventId: string) => (await listTeams(eventId)).map((t) => `${t.number}${t.name}`).join(' ');

  test('a team moved up takes the number, and the teams from there to its old place move down one', async () => {
    const { eventId, en, teams } = await fiveTeams();

    await updateTeam(eventId, teams[3]!.id, { name: 'D', number: 2, languageId: en });

    expect(await order(eventId)).toBe('1A 2D 3B 4C 5E');
  });

  test('a team moved down takes the number, and the teams between move up one', async () => {
    const { eventId, en, teams } = await fiveTeams();

    await updateTeam(eventId, teams[0]!.id, { name: 'A', number: 4, languageId: en });

    expect(await order(eventId)).toBe('1B 2C 3D 4A 5E');
  });

  test('join codes stay with the team', async () => {
    const { eventId, en, teams } = await fiveTeams();

    await updateTeam(eventId, teams[4]!.id, { name: 'E', number: 1, languageId: en });

    const moved = (await listTeams(eventId)).find((t) => t.id === teams[4]!.id)!;
    expect([moved.number, moved.join_code]).toEqual([1, teams[4]!.joinCode]);
  });

  test('refuses a number past the last team, and any move while the run is in progress or paused', async () => {
    const { eventId, teams } = await fiveTeams();
    const id = teams[1]!.id;
    const status = (promise: Promise<unknown>) =>
      promise.then(
        () => 'ok',
        (error: HttpError) => error.status
      );

    expect(await status(checkTeamNumber(eventId, id, 6))).toBe(400);
    expect(await status(checkTeamNumber(eventId, id, 5))).toBe('ok');

    await sql`INSERT INTO runs (event_id, status) VALUES (${eventId}, 'not_started')`;

    const byStatus: Record<string, unknown> = {};

    for (const run of ['not_started', 'in_progress', 'paused', 'completed'] as const) {
      await setRunStatus(eventId, run);
      byStatus[run] = await status(checkTeamNumber(eventId, id, 1));
    }

    expect(byStatus).toEqual({ not_started: 'ok', in_progress: 423, paused: 423, completed: 'ok' });
    // Renaming a team keeps its number, so it's allowed during the run.
    await setRunStatus(eventId, 'in_progress');
    expect(await status(checkTeamNumber(eventId, id, 2))).toBe('ok');
  });
});
