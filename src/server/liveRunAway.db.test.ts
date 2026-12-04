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

  // #108: what the Results page shows organizers to decide a deduction.
  const auditEntries = async (eventId: string) =>
    (await sql`SELECT action, details FROM admin_audit_log WHERE event_id = ${eventId} ORDER BY id`) as {
      action: string;
      details: Record<string, unknown>;
    }[];

  const userName = async (userId: string) =>
    (await sql`SELECT trim(first_name || ' ' || last_name) AS name FROM users WHERE id = ${userId}`)[0].name;

  test('each absence is logged with what was on screen when it started; resets are logged and audited (#108)', async () => {
    const { host, teams, event, owner, show } = await open();
    const [eagles, lions] = event.teams;
    const awayLog = async (teamId: string) =>
      (await owner.get(`/api/events/${event.id}/results`)).data.teams.find((t: { id: string }) => t.id === teamId)
        .awayLog;

    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
    await show({ type: 'question', id: event.questionIds[1]!, phase: 'reading' });

    // Away from question 2 into the slide after it: the question is what counts. Within the grace period: not logged.
    const at = Date.now() - 60_000;
    await teams[0]!.ok({ type: 'AWAY_START', at });
    await show({ type: 'slide', id: event.slideIds[1]! });
    await teams[0]!.ok({ type: 'AWAY_END', at: at + 20_000 });
    await absence(teams[0]!, 3, 10_000);
    await absence(teams[1]!, 12, 5000);

    expect(await awayLog(eagles!.id)).toEqual([
      {
        kind: 'absence',
        startedAt: at,
        endedAt: at + 20_000,
        awayMs: 20_000,
        countedMs: 15_000,
        item: { type: 'question', number: 2, phase: 'reading' }
      }
    ]);
    expect(await awayLog(lions!.id)).toMatchObject([{ kind: 'absence', countedMs: 7000, item: { type: 'slide' } }]);

    // The host resets one team: logged with who and the total before, and audited. A total of 0 isn't.
    await host.ok({ type: 'RESET_AWAY', teamId: eagles!.id });
    await host.ok({ type: 'RESET_AWAY', teamId: eagles!.id });
    expect((await awayLog(eagles!.id)).at(-1)).toMatchObject({
      kind: 'reset',
      awayMs: 15_000,
      userName: await userName(event.owner.id)
    });
    expect((await awayLog(eagles!.id)).length).toBe(2);
    expect(await auditEntries(event.id)).toEqual([
      {
        action: 'team.reset_away',
        details: { teamId: eagles!.id, teamNumber: 1, teamName: eagles!.name, awayMs: 15_000 }
      }
    ]);

    // Back to start: every team's log is cleared, with one audit entry listing what each team had.
    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'not_started' });
    expect(await awayLog(eagles!.id)).toEqual([]);
    expect(await awayLog(lions!.id)).toEqual([]);
    expect((await auditEntries(event.id)).at(-1)).toEqual({
      action: 'team.reset_away',
      details: {
        reason: 'back_to_start',
        teams: [{ teamNumber: 2, teamName: lions!.name, awayMs: 7000, deduction: 0 }]
      }
    });

    // Nothing to reset: no entry.
    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
    await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'not_started' });
    expect((await auditEntries(event.id)).length).toBe(2);
  });

  test('owners and admins set, change and clear a deduction; the final points use it (#108)', async () => {
    const { host, event, owner, admin, judgeApi, teams } = await open();
    const [eagles] = event.teams;
    const path = `/api/events/${event.id}/results/teams/${eagles!.id}/deduction`;
    const eaglesResult = async () =>
      (await owner.get(`/api/events/${event.id}/results`)).data.teams.find((t: { id: string }) => t.id === eagles!.id);
    const results = await LiveClient.connect(server.url, 'results', { eventId: event.id, cookie: owner.cookie });

    try {
      expect((await eaglesResult()).deduction).toBeNull();

      // Set: open Results screens reload, and it's audited.
      results.mark();
      expect((await admin.put(path, { points: 3 })).status).toBe(200);
      await results.waitFor('RESULTS_CHANGED');
      expect((await eaglesResult()).deduction).toMatchObject({
        points: 3,
        updatedByName: await userName(event.admin.id)
      });

      // Changed by the owner: old → new. Saving the same again isn't a change.
      expect((await owner.put(path, { points: 2 })).status).toBe(200);
      expect((await owner.put(path, { points: 2 })).status).toBe(200);
      expect((await auditEntries(event.id)).map((entry) => entry.details)).toEqual([
        {
          teamId: eagles!.id,
          teamNumber: 1,
          teamName: eagles!.name,
          from: null,
          to: 3
        },
        {
          teamId: eagles!.id,
          teamNumber: 1,
          teamName: eagles!.name,
          from: 3,
          to: 2
        }
      ]);

      // Judges can't; points are whole and positive; the team must be in the event.
      expect((await judgeApi.put(path, { points: 1 })).status).toBe(403);
      expect((await owner.put(path, { points: 0 })).status).toBe(400);
      expect((await owner.put(path, { points: 1.5 })).status).toBe(400);
      expect(
        (await owner.put(`/api/events/${event.id}/results/teams/not-a-team/deduction`, { points: 1 })).status
      ).toBe(404);

      // Cleared.
      expect((await owner.delete(path)).status).toBe(200);
      expect((await eaglesResult()).deduction).toBeNull();
      expect((await auditEntries(event.id)).at(-1)?.details).toEqual(expect.objectContaining({ from: 2, to: null }));

      // Back to start clears it, like time away, and the audit entry says what the team had.
      await owner.put(path, { points: 4 });
      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
      await absence(teams[0]!, 10);
      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'not_started' });
      expect((await eaglesResult()).deduction).toBeNull();
      expect((await auditEntries(event.id)).at(-1)).toEqual({
        action: 'team.reset_away',
        details: {
          reason: 'back_to_start',
          teams: [{ teamNumber: 1, teamName: eagles!.name, awayMs: 5000, deduction: 4 }]
        }
      });
    } finally {
      results.close();
    }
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
