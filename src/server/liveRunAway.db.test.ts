// Away detection for team devices in a live run (#97): the team page reports when it goes away and comes back (in
// server time), hosts see it and each team's counted total. Counted only while connected (#110): the server ends an
// absence when the socket closes. See liveRun.db.test.ts.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { sql } from 'bun';
import { hasLocalDatabase } from '@/server/testing/localDatabase';
import { LiveClient } from '@/server/testing/liveClient';
import { openLiveRun, type LiveRun, type LiveRunOptions } from '@/server/testing/liveRun';
import { startTestServer, type TestServer } from '@/server/testing/testServer';

describe.skipIf(!hasLocalDatabase)('live run: away detection', () => {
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

  const open = async (options: LiveRunOptions = {}) =>
    (run = await openLiveRun(server.url, {
      teams: 2,
      ...options,
      settings: { awayDetection: true, awayGracePeriod: 5, ...options.settings }
    }));

  // The team's page is away for `seconds`, back `endedAgo` ms ago (server and tests share the clock): AWAY_START, then
  // AWAY_END. Resolves with AWAY_END's ACK.
  const absence = async (team: LiveClient, seconds: number, endedAgo = 0) => {
    const endedAt = Date.now() - endedAgo;

    await team.ok({ type: 'AWAY_START', at: endedAt - seconds * 1000 });
    return await team.ok({ type: 'AWAY_END', at: endedAt });
  };

  const storedTotal = async (teamId: string) =>
    Number((await sql`SELECT away_ms FROM team_away WHERE team_id = ${teamId}`)[0]?.away_ms ?? 0);

  // The host's latest view of the team, merging every TEAM_STATUS update.
  const hostView = async (host: LiveClient, teamId: string) => {
    await host.sync();
    return host.messages
      .filter((m) => m.type === 'TEAM_STATUS')
      .flatMap((m) => m.teams.filter((t) => t.id === teamId))
      .reduce((view, update) => ({ ...view, ...update }), {} as Record<string, unknown>);
  };

  test('off by default: teams are told, and absences change nothing', async () => {
    const { host, teams, event } = await open({ settings: { awayDetection: false } });
    const team = event.teams[0]!;

    expect(await teams[0]!.waitFor('AWAY_SETTINGS')).toMatchObject({ enabled: false });

    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
    await absence(teams[0]!, 20);
    await host.sync();

    expect(host.messages.some((m) => m.type === 'TEAM_STATUS' && m.teams.some((t) => t.awaySince))).toBe(false);
    expect(await storedTotal(team.id)).toBe(0);
  });

  test('the host sees a team away at once; each absence counts only beyond the grace period', async () => {
    const { host, teams, event } = await open();
    const team = event.teams[0]!;
    const eagles = teams[0]!;

    expect(await eagles.waitFor('AWAY_SETTINGS')).toMatchObject({ enabled: true, gracePeriod: 5 });
    expect(await eagles.waitFor('AWAY_TOTAL')).toMatchObject({ awayMs: 0 });
    expect(await hostView(host, team.id)).toMatchObject({ awaySince: null, awayMs: 0 });

    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });

    // Away: the host sees it right away, with no grace period.
    const at = Date.now() - 63_000;
    await eagles.ok({ type: 'AWAY_START', at });
    expect(await hostView(host, team.id)).toMatchObject({ awaySince: at, status: 'connected' });

    // Back after 3 s: under the grace period, nothing counts.
    eagles.mark();
    await eagles.ok({ type: 'AWAY_END', at: at + 3000 });
    expect(await eagles.waitFor('AWAY_TOTAL')).toMatchObject({
      awayMs: 0,
      absence: { awayMs: 3000, countedMs: 0, gracePeriod: 5 }
    });
    expect(await hostView(host, team.id)).toMatchObject({ awaySince: null, awayMs: 0 });

    // 20 s away: 15 s counts. Then 8 s: 3 s more. The grace period applies to every absence. The Results page is
    // told, and lists each team's time away.
    const results = await LiveClient.connect(server.url, 'results', { eventId: event.id, cookie: run!.owner.cookie });
    eagles.mark();
    await absence(eagles, 20, 30_000);
    expect(await eagles.waitFor('AWAY_TOTAL')).toMatchObject({
      awayMs: 15_000,
      absence: { awayMs: 20_000, countedMs: 15_000, gracePeriod: 5 }
    });

    await results.waitFor('RESULTS_CHANGED');
    results.close();
    const scores = await run!.owner.get(`/api/events/${event.id}/results`);
    expect(scores.data.awayDetection).toBe(true);
    expect(scores.data.teams.map((t: { awayMs: number }) => t.awayMs)).toEqual([15_000, 0, 0]);

    const back = Date.now();
    eagles.mark();
    await eagles.ok({ type: 'AWAY_START', at: back - 8000 });
    await eagles.ok({ type: 'AWAY_END', at: back });
    expect(await eagles.waitFor('AWAY_TOTAL')).toMatchObject({ awayMs: 18_000 });
    expect(await hostView(host, team.id)).toMatchObject({ awayMs: 18_000 });

    // Back again (its ACK was lost and it was resent) with no absence open: nothing more counts.
    const before = eagles.messages.length;
    await eagles.ok({ type: 'AWAY_END', at: back });
    await eagles.sync();
    expect(eagles.messages.slice(before).some((m) => m.type === 'AWAY_TOTAL')).toBe(false);
    expect(await storedTotal(team.id)).toBe(18_000);

    // Other teams are unaffected, and a new host screen gets the stored totals.
    const otherHost = await LiveClient.connect(server.url, 'host', { eventId: event.id, cookie: run!.owner.cookie });
    await otherHost.waitFor('TEAM_STATUS');
    expect(await hostView(otherHost, team.id)).toMatchObject({ awayMs: 18_000 });
    expect(await hostView(otherHost, event.teams[1]!.id)).toMatchObject({ awayMs: 0 });
    otherHost.close();
  });

  test('away counts only while connected: the server ends the absence when the socket closes (#110)', async () => {
    const { host, teams, event, reconnectTeam } = await open();
    const team = event.teams[0]!;

    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
    await teams[0]!.ok({ type: 'AWAY_START', at: Date.now() - 20_000 });
    expect(await hostView(host, team.id)).toMatchObject({ awaySince: expect.any(Number) });

    // The iPad drops the hidden tab's connection: offline, no longer away, and the absence ends at the last time the
    // server heard from the device (just now): 20 s, 15 s counted.
    teams[0]!.close();
    await host.waitFor('TEAM_STATUS', (m) => m.teams.some((t) => t.id === team.id && t.status === 'offline'));
    await host.waitFor('TEAM_STATUS', (m) => m.teams.some((t) => t.id === team.id && (t.awayMs ?? 0) > 0));
    const counted = await storedTotal(team.id);
    expect(counted).toBeGreaterThanOrEqual(15_000);
    expect(counted).toBeLessThan(16_000);
    expect(await hostView(host, team.id)).toMatchObject({ awaySince: null, awayMs: counted });

    // Back: the page's AWAY_END finds no absence open, so nothing counts twice; the time offline never counts.
    const eagles = await reconnectTeam(1);
    expect(await eagles.waitFor('AWAY_TOTAL')).toMatchObject({ awayMs: counted });
    await eagles.ok({ type: 'AWAY_END', at: Date.now() });
    expect(await storedTotal(team.id)).toBe(counted);
    expect(await hostView(host, team.id)).toMatchObject({ awayMs: counted, status: 'connected' });

    // Still away after reconnecting: a new absence starts.
    await eagles.ok({ type: 'AWAY_START', at: Date.now() });
    expect(await hostView(host, team.id)).toMatchObject({ awaySince: expect.any(Number) });
  });

  test('absences count only while the run is in progress', async () => {
    const { host, teams, event } = await open();

    await absence(teams[0]!, 20, 60_000);
    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'paused' });
    await absence(teams[0]!, 20);

    expect(await storedTotal(event.teams[0]!.id)).toBe(0);
  });

  test('the host resets one team; Back to start and Erase all answers reset every team', async () => {
    const { host, teams, event, owner, reconnectTeam } = await open();
    const [eagles, lions] = event.teams;

    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
    await absence(teams[0]!, 20, 60_000);
    await absence(teams[1]!, 10, 60_000);
    expect(await hostView(host, lions!.id)).toMatchObject({ awayMs: 5000 });

    // One team: its page is told too.
    teams[0]!.mark();
    await host.ok({ type: 'RESET_AWAY', teamId: eagles!.id });
    expect(await teams[0]!.waitFor('AWAY_TOTAL')).toEqual({ type: 'AWAY_TOTAL', awayMs: 0 });
    expect(await hostView(host, eagles!.id)).toMatchObject({ awayMs: 0 });
    expect(await storedTotal(eagles!.id)).toBe(0);
    expect(await storedTotal(lions!.id)).toBe(5000);
    expect((await host.send({ type: 'RESET_AWAY', teamId: 'not-a-team' })).ok).toBe(false);

    // Back to start: every team.
    await absence(teams[0]!, 20);
    teams[1]!.mark();
    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'not_started' });
    expect(await teams[1]!.waitFor('AWAY_TOTAL')).toMatchObject({ awayMs: 0 });
    expect(await hostView(host, eagles!.id)).toMatchObject({ awayMs: 0 });
    expect(await hostView(host, lions!.id)).toMatchObject({ awayMs: 0 });
    expect(await storedTotal(eagles!.id)).toBe(0);

    // Erase all answers (allowed once the run isn't in progress): every team, and the pages reconnect.
    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
    await absence(teams[1]!, 20);
    expect(await storedTotal(lions!.id)).toBe(15_000);
    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'completed' });
    await sql`UPDATE team_away SET away_ms = 7000 WHERE team_id = ${eagles!.id}`;

    expect((await owner.post(`/api/events/${event.id}/answers/reset`)).status).toBe(200);
    await teams[1]!.closed;
    expect(await storedTotal(eagles!.id)).toBe(0);
    expect(await storedTotal(lions!.id)).toBe(0);
    expect(await (await reconnectTeam(2)).waitFor('AWAY_TOTAL')).toMatchObject({ awayMs: 0 });
  });

  test('turning it off clears who is away and tells the teams; the grace period reaches them too', async () => {
    const { host, teams, event } = await open();
    const team = event.teams[0]!;

    await teams[0]!.ok({ type: 'AWAY_START', at: Date.now() });
    expect(await hostView(host, team.id)).toMatchObject({ awaySince: expect.any(Number) });

    teams[1]!.mark();
    await host.ok({ type: 'UPDATE_SETTINGS', settings: { awayGracePeriod: 10 } });
    expect(await teams[1]!.waitFor('AWAY_SETTINGS')).toMatchObject({ enabled: true, gracePeriod: 10 });

    teams[1]!.mark();
    await host.ok({ type: 'UPDATE_SETTINGS', settings: { awayDetection: false } });
    expect(await teams[1]!.waitFor('AWAY_SETTINGS')).toMatchObject({ enabled: false });
    expect(await hostView(host, team.id)).toMatchObject({ awaySince: null });
  });
});
