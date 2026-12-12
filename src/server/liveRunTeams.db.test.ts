// Teams in a live run (#78): joining with a code, a device holding its team only while connected, offline reasons,
// the host disconnecting a device, new codes, reconnecting with the device's token and answers resent after a
// reconnect (#44, #49, #50, #30, #110). See liveRun.db.test.ts.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { sql } from 'bun';
import { hasLocalDatabase } from '@/server/testing/localDatabase';
import { joinTeam, LiveClient } from '@/server/testing/liveClient';
import { isItem, openLiveRun, type LiveRun, type LiveRunOptions } from '@/server/testing/liveRun';
import { startTestServer, type TestServer } from '@/server/testing/testServer';
import { TEAM_DISCONNECTED_CLOSE_CODE, TEAM_REPLACED_CLOSE_CODE, type TeamStatusUpdate } from '@/types';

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

  // A TEAM_STATUS that updates the team with these fields.
  const teamUpdate = (id: string, fields: Partial<TeamStatusUpdate>) => (m: { teams: TeamStatusUpdate[] }) =>
    m.teams.some(
      (t) => t.id === id && Object.entries(fields).every(([key, value]) => t[key as keyof TeamStatusUpdate] === value)
    );

  test('a team joins with its code; the same device may join again', async () => {
    const { event } = await open({ teams: 0 });
    const team = event.teams[0]!;

    // Codes are typed loosely: lower case and spaces are fine.
    const loose = `${team.joinCode.slice(0, 3).toLowerCase()} ${team.joinCode.slice(3).toLowerCase()}`;
    const first = await joinTeam(server.url, loose);
    expect(first.status).toBe(200);
    expect(first.data).toEqual({ kind: 'team', event: { name: event.name }, team: { number: 1, name: 'Eagles' } });
    expect(first.cookie).toMatch(/^teamToken=/);

    const again = await joinTeam(server.url, team.joinCode, first.cookie!);
    expect(again.status).toBe(200);

    expect((await joinTeam(server.url, 'ZZZZZZ')).status).toBe(404);
  });

  test('a device holds its team only while connected: another device is refused, then takes the team over', async () => {
    const { host, teams, event, teamCookies } = await open({ teams: 1 });
    const team = event.teams[0]!;

    // Connected: refused.
    const refused = await joinTeam(server.url, team.joinCode);
    expect(refused.status).toBe(409);
    expect(refused.data.error).toBe(
      'Team 1 is connected on another device. Close it there first, or ask the host to disconnect it.'
    );

    // Its connection closes: the lock is gone, and another device takes the team.
    teams[0]!.close(1001);
    await teams[0]!.closed;
    await host.waitFor('TEAM_STATUS', teamUpdate(team.id, { status: 'offline' }));

    const other = await joinTeam(server.url, team.joinCode);
    expect(other.status).toBe(200);
    expect(other.cookie).not.toBe(teamCookies[0]);

    // The first device comes back: its token no longer works, and it's told why.
    const old = await LiveClient.connect(server.url, 'team', { cookie: teamCookies[0] });
    expect(await old.waitFor('CONNECTION_ERROR')).toMatchObject({ code: 'TAKEN_OVER' });
    old.close();

    // The new device connects; now the first is refused.
    const taken = await LiveClient.connect(server.url, 'team', { cookie: other.cookie! });
    expect((await taken.waitFor('TEAM_INFO')).team.id).toBe(team.id);
    await host.waitFor('TEAM_STATUS', teamUpdate(team.id, { status: 'connected' }));
    expect((await joinTeam(server.url, team.joinCode, teamCookies[0])).status).toBe(409);
    taken.close();
  });

  test('an offline team shows why: it left the page (1001) or its connection dropped; online again, no reason', async () => {
    const { host, teams, event, reconnectTeam } = await open({ teams: 2 });
    const [eagles, lions] = event.teams;

    // Before anything happened: online, no reason.
    const online = await host.waitFor('TEAM_STATUS', teamUpdate(eagles!.id, { status: 'connected' }));
    expect(online.teams.find((t) => t.id === eagles!.id)).toMatchObject({ offlineReason: null });

    // Closed, reloaded or navigated away: the page says it's going away.
    teams[0]!.close(1001);
    await host.waitFor('TEAM_STATUS', teamUpdate(eagles!.id, { status: 'offline', offlineReason: 'left_page' }));

    // A connection that ends with no code (the page closing a socket that looked broken, 1005) dropped.
    teams[1]!.close();
    await host.waitFor('TEAM_STATUS', teamUpdate(lions!.id, { status: 'offline', offlineReason: 'dropped' }));

    // A new host screen gets the reasons too.
    const otherHost = await LiveClient.connect(server.url, 'host', { eventId: event.id, cookie: run!.owner.cookie });
    const statuses = (await otherHost.waitFor('TEAM_STATUS')).teams;
    expect(statuses.find((t) => t.id === eagles!.id)).toMatchObject({ status: 'offline', offlineReason: 'left_page' });
    expect(statuses.find((t) => t.id === lions!.id)).toMatchObject({ status: 'offline', offlineReason: 'dropped' });
    otherHost.close();

    // Back: no reason.
    host.mark();
    await reconnectTeam(1);
    await host.waitFor('TEAM_STATUS', teamUpdate(eagles!.id, { status: 'connected', offlineReason: null }));
  });

  test('the host disconnects a device (4005): offline, disconnected by the host; any device may join again', async () => {
    const { host, teams, event, teamCookies } = await open({ teams: 2 });
    const team = event.teams[0]!;

    await host.ok({ type: 'DISCONNECT_TEAM', teamId: team.id });
    expect((await teams[0]!.closed).code).toBe(TEAM_DISCONNECTED_CLOSE_CODE);
    await host.waitFor('TEAM_STATUS', teamUpdate(team.id, { status: 'offline', offlineReason: 'disconnected' }));

    // The other team is untouched.
    await teams[1]!.sync();

    // The same device joins again with the code (the page's Join again button) and connects.
    expect((await joinTeam(server.url, team.joinCode, teamCookies[0])).status).toBe(200);
    const back = await LiveClient.connect(server.url, 'team', { cookie: teamCookies[0] });
    expect((await back.waitFor('TEAM_INFO')).team.id).toBe(team.id);
    await host.waitFor('TEAM_STATUS', teamUpdate(team.id, { status: 'connected', offlineReason: null }));

    // Disconnected again, another device may take it instead.
    await host.ok({ type: 'DISCONNECT_TEAM', teamId: team.id });
    await back.closed;
    expect((await joinTeam(server.url, team.joinCode)).status).toBe(200);

    // A team that isn't connected: nothing to do. One that isn't in the event: refused.
    expect((await host.send({ type: 'DISCONNECT_TEAM', teamId: team.id })).ok).toBe(true);
    expect((await host.send({ type: 'DISCONNECT_TEAM', teamId: 'not-a-team' })).ok).toBe(false);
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

  test('a dropped team shows as offline, and its device reconnects with its token and sees its answer', async () => {
    const { host, teams, event, openQuestion, reconnectTeam } = await open({ teams: 1 });
    const team = event.teams[0]!;

    await openQuestion(1);
    await teams[0]!.ok({ type: 'SUBMIT_ANSWER', answer: 'Ten days' });

    host.mark();
    teams[0]!.close();
    await host.waitFor('TEAM_STATUS', teamUpdate(team.id, { status: 'offline', offlineReason: 'dropped' }));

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
