// Team join codes and device tokens (#44) against a real database. Runs only when POSTGRES_URL is a local dev
// database (`mise run db`); CI has none, so it skips there.
import {
  addTeam,
  claimTeamDevice,
  getTeam,
  getTeamByDeviceToken,
  getTeamByJoinCode,
  listTeams,
  newDeviceToken,
  releaseTeamDevice,
  renewJoinCode,
  saveTeams
} from '@/server/services/teams';
import { normalizeJoinCode } from '@/joinCode';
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

describe.skipIf(!isLocalDatabase())('team join codes', () => {
  test('every new team gets a valid, distinct code', async () => {
    const a = await makeTeam();
    const b = await makeTeam();

    expect(normalizeJoinCode(a.joinCode)).toBe(a.joinCode);
    expect(a.joinCode).not.toBe(b.joinCode);
    expect((await getTeamByJoinCode(a.joinCode))?.id).toBe(a.id);
  });

  test('one device holds a team until it is released', async () => {
    const { eventId, id } = await makeTeam();
    const first = newDeviceToken();
    const second = newDeviceToken();

    expect(await getTeamByDeviceToken(first)).toBeNull();
    expect(await claimTeamDevice(id, first)).toBe(true);
    expect(await claimTeamDevice(id, second)).toBe(false);
    expect((await getTeamByDeviceToken(first))?.id).toBe(id);
    expect((await getTeam(eventId, id))?.has_device).toBe(true);

    // Another event can't release it.
    expect(await releaseTeamDevice('another-event', id)).toBe(false);
    expect((await getTeamByDeviceToken(first))?.id).toBe(id);

    expect(await releaseTeamDevice(eventId, id)).toBe(true);
    expect(await getTeamByDeviceToken(first)).toBeNull();
    expect(await claimTeamDevice(id, second)).toBe(true);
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

describe.skipIf(!isLocalDatabase())('saveTeams', () => {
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
