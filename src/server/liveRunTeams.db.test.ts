// Teams in a live run (#78): joining with a code, one device per team, releasing a device, new codes, reconnecting
// with the device's token and answers resent after a reconnect (#44, #48, #49, #50, #30). See liveRun.db.test.ts.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { sql } from 'bun';
import { hasLocalDatabase } from '@/server/testing/localDatabase';
import { joinTeam, LiveClient } from '@/server/testing/liveClient';
import { isItem, openLiveRun, type LiveRun, type LiveRunOptions } from '@/server/testing/liveRun';
import { startTestServer, type TestServer } from '@/server/testing/testServer';
import { TEAM_REPLACED_CLOSE_CODE } from '@/types';

describe.skipIf(!hasLocalDatabase)('live run: teams', () => {
  let server: TestServer;
  let run: LiveRun | undefined;

  beforeAll(async () => {
    server = await startTestServer();
  });

  afterAll(async () => {
    await server?.stop();
  });

  afterEach(async () => {
    await run?.close();
    run = undefined;
  });

  const open = async (options: LiveRunOptions = {}) => (run = await openLiveRun(server.url, options));

  test('a team joins with its code; a second device is refused, the same device may join again', async () => {
    const { event } = await open({ teams: 0 });
    const team = event.teams[0]!;

    // Codes are typed loosely: lower case and spaces are fine.
    const loose = `${team.joinCode.slice(0, 3).toLowerCase()} ${team.joinCode.slice(3).toLowerCase()}`;
    const first = await joinTeam(server.url, loose);
    expect(first.status).toBe(200);
    expect(first.data).toEqual({ event: { name: event.name }, team: { number: 1, name: 'Eagles' } });
    expect(first.cookie).toMatch(/^teamToken=/);

    const second = await joinTeam(server.url, team.joinCode);
    expect(second.status).toBe(409);
    expect(second.data.error).toBe('Team 1 is already connected on another device. Ask the host to release it.');

    const again = await joinTeam(server.url, team.joinCode, first.cookie!);
    expect(again.status).toBe(200);

    expect((await joinTeam(server.url, 'ZZZZZZ')).status).toBe(404);
  });

  test('the host releases a device: it is disconnected, its token stops working, and another device can join', async () => {
    const { host, teams, event, teamCookies } = await open({ teams: 1 });
    const team = event.teams[0]!;

    await host.ok({ type: 'RELEASE_TEAM_DEVICE', teamId: team.id });

    expect(await teams[0]!.waitFor('CONNECTION_ERROR')).toMatchObject({ code: 'RELEASED' });
    await teams[0]!.closed;
    await host.waitFor('TEAM_STATUS', (m) => m.teams.some((t) => t.id === team.id && t.hasDevice === false));
    // Released, so it shows offline at once rather than reconnecting.
    await host.waitFor('TEAM_STATUS', (m) => m.teams.some((t) => t.id === team.id && t.status === 'offline'));

    const old = await LiveClient.connect(server.url, 'team', { cookie: teamCookies[0] });
    expect(await old.waitFor('CONNECTION_ERROR')).toMatchObject({ code: 'NOT_JOINED' });
    old.close();

    const replacement = await joinTeam(server.url, team.joinCode);
    expect(replacement.status).toBe(200);
    expect(replacement.cookie).not.toBe(teamCookies[0]);
  });

  test('a team whose page went away (close code 1001) shows as having left the page, until it is back', async () => {
    const { host, teams, event, reconnectTeam } = await open({ teams: 2 });
    const [eagles, lions] = event.teams;
    const status = (id: string) => (m: { teams: { id: string; status?: string }[] }) =>
      m.teams.some((t) => t.id === id && t.status === 'reconnecting');

    // Closed, reloaded or navigated away: the page says it's going away.
    teams[0]!.close(1001);
    expect((await host.waitFor('TEAM_STATUS', status(eagles!.id))).teams[0]).toMatchObject({ leftPage: true });

    // A dropped connection says nothing of the kind.
    teams[1]!.close();
    expect((await host.waitFor('TEAM_STATUS', status(lions!.id))).teams[0]).toMatchObject({ leftPage: false });

    // Back: no longer.
    host.mark();
    await reconnectTeam(1);
    const back = await host.waitFor('TEAM_STATUS', (m) =>
      m.teams.some((t) => t.id === eagles!.id && t.status === 'connected')
    );
    expect(back.teams[0]).toMatchObject({ leftPage: false });
  });

  test('a new join code replaces the old one; the joined device stays connected', async () => {
    const { host, teams, event, openQuestion } = await open({ teams: 1 });
    const team = event.teams[0]!;

    await host.ok({ type: 'RENEW_JOIN_CODE', teamId: team.id });
    const renewed = await host.waitFor('TEAM_STATUS', (m) =>
      m.teams.some((t) => t.id === team.id && !!t.joinCode && t.joinCode !== team.joinCode)
    );
    const newCode = renewed.teams.find((t) => t.id === team.id)!.joinCode!;
    expect(newCode).not.toBe(team.joinCode);

    expect((await joinTeam(server.url, team.joinCode)).status).toBe(404);

    await openQuestion(1);
    expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days' })).ok).toBe(true);
  });

  test('a dropped team shows as reconnecting, and its device reconnects with its token and sees its answer', async () => {
    const { host, teams, event, openQuestion, reconnectTeam } = await open({ teams: 1 });
    const team = event.teams[0]!;

    await openQuestion(1);
    await teams[0]!.ok({ type: 'SUBMIT_ANSWER', answer: 'Ten days' });

    host.mark();
    teams[0]!.close();
    await host.waitFor('TEAM_STATUS', (m) => m.teams.some((t) => t.id === team.id && t.status === 'reconnecting'));

    const back = await reconnectTeam(1);
    await host.waitFor('TEAM_STATUS', (m) => m.teams.some((t) => t.id === team.id && t.status === 'connected'));

    const item = back.latest('ACTIVE_ITEM')!.activeItem;
    expect(item && 'answers' in item && item.answers[team.id]?.answerText).toBe('Ten days');
    expect(back.latest('TEAM_INFO')!.team.id).toBe(team.id);
  });

  test('the same device in a second tab replaces the first (4003)', async () => {
    const { teams, reconnectTeam } = await open({ teams: 1 });

    const second = await reconnectTeam(1);
    expect((await teams[0]!.closed).code).toBe(TEAM_REPLACED_CLOSE_CODE);

    // The new tab works.
    await second.sync();
  });

  test('an answer queued while offline is saved when resent while its question is open, refused once it closed', async () => {
    const { teams, event, openQuestion, reconnectTeam, show } = await open({ teams: 2 });
    const [q1, q2] = event.questionIds;

    await openQuestion(1);

    // Team 1 drops mid-question; its page keeps the answer and resends it, with the question id, on reconnect.
    teams[0]!.close();
    await teams[0]!.closed;
    const back = await reconnectTeam(1);
    expect((await back.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days', questionId: q1 })).ok).toBe(true);
    await back.waitFor(
      'ACTIVE_ITEM',
      isItem(q1!, 'prompt', (i) => 'answers' in i && i.answers[event.teams[0]!.id]?.answerText === 'Ten days')
    );

    // Team 2 drops; the host moves on before it's back, so its queued answer is refused and nothing is saved.
    teams[1]!.close();
    await teams[1]!.closed;
    await show({ type: 'question', id: q2!, phase: 'reading' });
    const late = await reconnectTeam(2);
    expect(await late.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days', questionId: q1 })).toMatchObject({
      ok: false,
      error: 'The question isn’t open for answers right now.'
    });

    const rows = await sql`SELECT team_id FROM answers WHERE question_id = ${q1}`;
    expect(rows.map((r: { team_id: string }) => r.team_id)).toEqual([event.teams[0]!.id]);
  });
});
