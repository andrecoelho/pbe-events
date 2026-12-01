// Away detection for team devices in a live run (#97): the team page reports when it goes away and each absence
// once it ends (in server time), hosts see it and each team's counted total. See liveRun.db.test.ts.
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

  // An absence of `seconds` that ended `endedAgo` ms ago (server and tests share the clock).
  const absence = (seconds: number, endedAgo = 0) => {
    const endedAt = Date.now() - endedAgo;
    return { type: 'AWAY_END', startedAt: endedAt - seconds * 1000, endedAt };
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
    await teams[0]!.ok({ type: 'AWAY_START', at: Date.now() });
    await teams[0]!.ok(absence(20));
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
    const at = Date.now() - 1000;
    await eagles.ok({ type: 'AWAY_START', at });
    expect(await hostView(host, team.id)).toMatchObject({ awaySince: at, status: 'connected' });

    // Back after 3 s: under the grace period, nothing counts.
    eagles.mark();
    await eagles.ok(absence(3, 60_000));
    expect(await eagles.waitFor('AWAY_TOTAL')).toMatchObject({
      awayMs: 0,
      absence: { awayMs: 3000, countedMs: 0, gracePeriod: 5 }
    });
    expect(await hostView(host, team.id)).toMatchObject({ awaySince: null, awayMs: 0 });

    // 20 s away: 15 s counts. Then 8 s: 3 s more. The grace period applies to every absence. The Results page is
    // told, and lists each team's time away.
    const results = await LiveClient.connect(server.url, 'results', { eventId: event.id, cookie: run!.owner.cookie });
    eagles.mark();
    await eagles.ok(absence(20, 30_000));
    expect(await eagles.waitFor('AWAY_TOTAL')).toMatchObject({
      awayMs: 15_000,
      absence: { awayMs: 20_000, countedMs: 15_000, gracePeriod: 5 }
    });

    await results.waitFor('RESULTS_CHANGED');
    results.close();
    const scores = await run!.owner.get(`/api/events/${event.id}/results`);
    expect(scores.data.awayDetection).toBe(true);
    expect(scores.data.teams.map((t: { awayMs: number }) => t.awayMs)).toEqual([15_000, 0, 0]);

    const last = absence(8);
    eagles.mark();
    await eagles.ok(last);
    expect(await eagles.waitFor('AWAY_TOTAL')).toMatchObject({ awayMs: 18_000 });
    expect(await hostView(host, team.id)).toMatchObject({ awayMs: 18_000 });

    // The same absence sent again (its ACK was lost) counts once.
    const before = eagles.messages.length;
    await eagles.ok(last);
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

  test('a disconnected team is offline, not away; absences from while it was disconnected count on reconnect', async () => {
    const { host, teams, event, reconnectTeam } = await open();
    const team = event.teams[0]!;

    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
    await teams[0]!.ok({ type: 'AWAY_START', at: Date.now() });
    expect(await hostView(host, team.id)).toMatchObject({ awaySince: expect.any(Number) });

    // The iPad drops the hidden tab's connection: reconnecting, no longer away.
    teams[0]!.close();
    await host.waitFor('TEAM_STATUS', (m) => m.teams.some((t) => t.id === team.id && t.status === 'reconnecting'));
    expect(await hostView(host, team.id)).toMatchObject({ awaySince: null });

    // Back: the queued absence arrives after reconnecting and counts.
    const eagles = await reconnectTeam(1);
    expect(await eagles.waitFor('AWAY_TOTAL')).toMatchObject({ awayMs: 0 });
    await eagles.ok(absence(30));
    expect(await eagles.waitFor('AWAY_TOTAL', (m) => m.awayMs > 0)).toMatchObject({ awayMs: 25_000 });
    expect(await hostView(host, team.id)).toMatchObject({ awayMs: 25_000, status: 'connected' });

    // It survives the event being reset in memory.
    expect(await storedTotal(team.id)).toBe(25_000);
  });

  test('absences count only while the run is in progress', async () => {
    const { host, teams, event } = await open();

    await teams[0]!.ok(absence(20));
    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'paused' });
    await teams[0]!.ok(absence(20));

    expect(await storedTotal(event.teams[0]!.id)).toBe(0);
  });

  test('the host resets one team; Back to start and Erase all answers reset every team', async () => {
    const { host, teams, event, owner, reconnectTeam } = await open();
    const [eagles, lions] = event.teams;

    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
    await teams[0]!.ok(absence(20, 60_000));
    await teams[1]!.ok(absence(10, 60_000));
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
    await teams[0]!.ok(absence(20));
    teams[1]!.mark();
    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'not_started' });
    expect(await teams[1]!.waitFor('AWAY_TOTAL')).toMatchObject({ awayMs: 0 });
    expect(await hostView(host, eagles!.id)).toMatchObject({ awayMs: 0 });
    expect(await hostView(host, lions!.id)).toMatchObject({ awayMs: 0 });
    expect(await storedTotal(eagles!.id)).toBe(0);

    // Erase all answers (allowed once the run isn't in progress): every team, and the pages reconnect.
    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
    await teams[1]!.ok(absence(20));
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
