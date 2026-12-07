// Running an event over the live-run WebSocket (#78): connecting, run status, the items the server builds (#95),
// answers and the timer. Drives the real server (its own process) on a local database as host, presenter, judge
// and teams; each test gets a fresh demo event. Teams: liveRunTeams.db.test.ts; grading: liveRunGrading.db.test.ts.
// The protocol: docs/WEBSOCKET_ARCHITECTURE.md.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { sql } from 'bun';
import { hasLocalDatabase } from '@/server/testing/localDatabase';
import { joinTeam, LiveClient, signIn } from '@/server/testing/liveClient';
import { isItem, openLiveRun, promptItem, type LiveRun, type LiveRunOptions } from '@/server/testing/liveRun';
import { createTestEvent, deleteTestEvent, type TestEvent } from '@/server/testing/testEvent';
import { startTestServer, type TestServer } from '@/server/testing/testServer';
import { EVENT_DISCONNECTED_CLOSE_CODE, EVENT_RESET_CLOSE_CODE } from '@/types';

describe.skipIf(!hasLocalDatabase)('live run', () => {
  let server: TestServer;
  let run: LiveRun | undefined;
  const extraEvents: TestEvent[] = [];

  beforeAll(async () => {
    server = await startTestServer();
  });

  afterAll(async () => {
    await server?.stop();
  });

  afterEach(async () => {
    await run?.close();
    run = undefined;

    for (const event of extraEvents.splice(0)) await deleteTestEvent(event);
  });

  const open = async (options: LiveRunOptions = {}) => (run = await openLiveRun(server.url, options));

  // Another event, with its own owner, for the checks that ids from one event don't work in another.
  const otherEvent = async () => {
    const event = await createTestEvent();

    extraEvents.push(event);

    return event;
  };

  const answerRows = (questionId: string) =>
    sql`SELECT team_id, answer, auto_points_awarded, points_awarded FROM answers WHERE question_id = ${questionId}`;

  describe('connecting', () => {
    test('each role gets the event’s state when it connects', async () => {
      const { host, presenter, judge, teams, event } = await open();

      const statuses = host.all('TEAM_STATUS')[0]!.teams;
      expect(statuses.map((t) => [t.number, t.name, t.status, t.offlineReason])).toEqual([
        [1, 'Eagles', 'offline', null],
        [2, 'Lions', 'offline', null],
        [3, 'Águilas', 'offline', null]
      ]);
      // Then each team connected.
      await host.waitFor('TEAM_STATUS', (m) =>
        m.teams.some((t) => t.id === event.teams[2]!.id && t.status === 'connected')
      );
      expect(host.latest('ACTIVE_ITEM')!.activeItem).toBeNull();
      // Only hosts get the run's settings (#23): the defaults, with the test event's grace period of 0.
      expect(host.latest('SETTINGS')!.settings).toEqual({
        autoLock: true,
        timers: true,
        earlyNext: false,
        gracePeriod: 0,
        autoAdvance: false,
        awayDetection: false,
        awayGracePeriod: 5,
        pauseMessage: 'The event is paused.',
        pauseCountdown: 300,
        showCompletionMessage: true,
        completionMessage: 'The event is completed.\nThank you!'
      });

      for (const client of [presenter, judge, ...teams]) {
        expect(client.latest('SETTINGS')).toBeUndefined();
      }

      for (const client of [presenter, judge]) {
        expect(
          Object.values(client.latest('LANGUAGES')!.languages)
            .map((l) => l.code)
            .sort()
        ).toEqual(['en', 'es']);
        expect(client.latest('RUN_STATUS')!.status).toBe('not_started');
      }

      const team3 = teams[2]!;
      expect(team3.latest('EVENT_INFO')!.event).toEqual({ id: event.id, name: event.name });
      expect(team3.latest('TEAM_INFO')!.team).toMatchObject({
        id: event.teams[2]!.id,
        name: 'Águilas',
        languageCode: 'es'
      });
      expect(team3.latest('RUN_STATUS')!.status).toBe('not_started');
    });

    test('a language’s new color reaches every open screen at once, even mid-run (#8)', async () => {
      const { host, presenter, judge, teams, owner, event } = await open();

      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
      const es = presenter.latest('LANGUAGES')!.languages.es!;
      const result = await owner.patch(`/api/events/${event.id}/languages/color`, { id: es.id, color: '#123456' });

      expect(result.status).toBe(200);
      // Only a #rrggbb (or #rgb) color is saved.
      expect((await owner.patch(`/api/events/${event.id}/languages/color`, { id: es.id, color: 'blue' })).status).toBe(
        400
      );

      for (const client of [host, presenter, judge, ...teams]) {
        await client.waitFor('LANGUAGES', (m) => m.languages.es?.color === '#123456');
      }
    });

    test('a connection without the right role or device is refused', async () => {
      const { event, judgeApi, baseUrl } = await open({ teams: 0 });
      const other = await otherEvent();
      const otherOwner = await signIn(baseUrl, other.owner);

      const refusal = async (role: 'host' | 'presenter' | 'judge' | 'results' | 'team', cookie?: string | null) => {
        const client = await LiveClient.connect(baseUrl, role, { eventId: event.id, cookie });
        const error = await client.waitFor('CONNECTION_ERROR');

        client.close();

        return error;
      };

      expect((await refusal('host')).message).toBe('Unauthorized');
      expect((await refusal('host', judgeApi.cookie)).message).toBe('Host permission denied');
      expect((await refusal('presenter', judgeApi.cookie)).message).toBe('Presenter permission denied');
      expect((await refusal('results', judgeApi.cookie)).message).toBe('Results permission denied');
      expect((await refusal('host', otherOwner.cookie)).message).toBe('Host permission denied');
      expect((await refusal('judge', otherOwner.cookie)).message).toBe('Judge permission denied');
      expect(await refusal('team')).toMatchObject({ code: 'NOT_JOINED' });
      // A token no team holds: another device took the team since (#110).
      expect(await refusal('team', 'teamToken=not-a-token')).toMatchObject({ code: 'TAKEN_OVER' });
    });

    test('connections that set the event up at the same moment share one live state (#52)', async () => {
      const event = await createTestEvent();
      extraEvents.push(event);

      const [owner, admin] = await Promise.all([signIn(server.url, event.owner), signIn(server.url, event.admin)]);
      const cookies = await Promise.all(
        event.teams.map((t) => joinTeam(server.url, t.joinCode).then((j) => j.cookie!))
      );

      // Nobody is connected to the event yet: all of these arrive together and set it up.
      const clients = await Promise.all([
        LiveClient.connect(server.url, 'host', { eventId: event.id, cookie: owner.cookie }),
        LiveClient.connect(server.url, 'presenter', { eventId: event.id, cookie: admin.cookie }),
        ...cookies.map((cookie) => LiveClient.connect(server.url, 'team', { cookie }))
      ]);

      try {
        await Promise.all(clients.map((c) => c.waitFor('ACTIVE_ITEM')));
        await clients[0]!.ok({ type: 'SET_ACTIVE_ITEM', item: { type: 'slide', id: event.slideIds[0]! } });

        for (const client of clients) {
          await client.waitFor('ACTIVE_ITEM', (m) => m.activeItem?.type === 'slide');
        }
      } finally {
        for (const client of clients) client.close();
      }
    });

    test('invalid messages, and messages for another role, are refused', async () => {
      const { host, judge, teams, event } = await open({ teams: 1 });

      // Not JSON.
      judge.ws.send('not json');
      await judge.waitFor('ERROR', (m) => m.code === 'INVALID_MESSAGE');

      // A judge sending a host message, a team sending a judge message, a host sending a team message.
      const fromJudge = await judge.send({ type: 'SET_ACTIVE_ITEM', item: { type: 'slide', id: event.slideIds[0]! } });
      const fromTeam = await teams[0]!.send({ type: 'UPDATE_POINTS', answerId: 'x', points: 1 });
      const fromHost = await host.send({ type: 'SUBMIT_ANSWER', answer: 'x' });
      const badShape = await host.send({ type: 'UPDATE_SETTINGS', settings: { gracePeriod: 'soon' } });
      const outOfRange = await host.send({ type: 'UPDATE_SETTINGS', settings: { gracePeriod: 601 } });
      const unknownSetting = await host.send({ type: 'UPDATE_SETTINGS', settings: { teleport: true } });
      const fromJudgeSettings = await judge.send({ type: 'UPDATE_SETTINGS', settings: { timers: false } });

      for (const ack of [fromJudge, fromTeam, fromHost, badShape, outOfRange, unknownSetting, fromJudgeSettings]) {
        expect(ack.ok).toBe(false);
      }

      // Nothing changed.
      await host.sync();
      expect(host.latest('ACTIVE_ITEM')!.activeItem).toBeNull();
      const [runRow] = await sql`SELECT active_item, settings FROM runs WHERE event_id = ${event.id}`;
      expect(runRow).toMatchObject({ active_item: null, settings: { gracePeriod: 0 } });
    });
  });

  describe('run status', () => {
    test('not started → in progress → paused → completed reaches every screen and is saved', async () => {
      const { host, presenter, judge, teams, owner, event } = await open();

      for (const status of ['in_progress', 'paused', 'in_progress', 'completed'] as const) {
        for (const c of [presenter, judge, ...teams]) c.mark();
        await host.ok({ type: 'UPDATE_RUN_STATUS', status });

        for (const c of [presenter, judge, ...teams]) {
          await c.waitFor('RUN_STATUS', (m) => m.status === status);
        }

        expect((await owner.get(`/api/events/${event.id}/run`)).data.run.status).toBe(status);
      }
    });

    test('back to the start keeps answers and locks; unlocking and erasing wait until the run stops', async () => {
      const { host, teams, owner, event, presenter } = await open({ teams: 1 });
      const [q1] = event.questionIds;

      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
      await run!.openQuestion(1);
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days' })).ok).toBe(true);
      await host.ok({ type: 'SET_QUESTION_LOCKED', questionId: q1, locked: true });

      // While the run is in progress, neither reset is allowed.
      expect((await owner.post(`/api/events/${event.id}/questions/unlock`)).status).toBe(423);
      expect((await owner.post(`/api/events/${event.id}/answers/reset`)).status).toBe(423);

      // Back to the start (#26): the answers and the lock stay.
      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'not_started' });
      await host.ok({ type: 'SET_ACTIVE_ITEM', item: null });
      expect(await answerRows(q1!)).toHaveLength(1);
      expect((await sql`SELECT locked FROM questions WHERE id = ${q1}`)[0].locked).toBe(true);

      // Unlock all questions: the answers stay, and every page is told to reload (4004).
      const unlocked = await owner.post(`/api/events/${event.id}/questions/unlock`);
      expect(unlocked.status).toBe(200);
      expect((await presenter.closed).code).toBe(EVENT_RESET_CLOSE_CODE);
      expect((await sql`SELECT locked FROM questions WHERE id = ${q1}`)[0].locked).toBe(false);
      expect(await answerRows(q1!)).toHaveLength(1);

      // Erase all answers.
      expect((await owner.post(`/api/events/${event.id}/answers/reset`)).status).toBe(200);
      expect(await answerRows(q1!)).toHaveLength(0);
    });
  });

  describe('disconnect everyone (#100)', () => {
    test('pauses the run first, ends absences, closes every socket with 4006; the first page back reopens it', async () => {
      const { host, presenter, judge, teams, owner, admin, judgeApi, event, openQuestion, reconnectTeam } = await open({
        teams: 2,
        seconds: 60,
        settings: { awayDetection: true, awayGracePeriod: 5 }
      });
      const q1 = event.questionIds[0]!;
      const eagles = event.teams[0]!;

      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
      await openQuestion(1);
      await teams[0]!.waitFor(
        'ACTIVE_ITEM',
        isItem(q1, 'prompt', (i) => 'endsAt' in i && i.endsAt !== null)
      );
      // Eagles' page has been away for 20 s: it counts up to the disconnect (15 s past the grace period).
      await teams[0]!.ok({ type: 'AWAY_START', at: Date.now() - 20_000 });

      // Judges can't; the event's admin can.
      expect((await judgeApi.post(`/api/admin/events/${event.id}/disconnect`)).status).toBe(403);
      expect((await admin.post(`/api/admin/events/${event.id}/disconnect`)).status).toBe(200);

      for (const client of [host, presenter, judge, ...teams]) {
        expect((await client.closed).code).toBe(EVENT_DISCONNECTED_CLOSE_CODE);
      }

      // Out of memory, paused, with the timer's time left saved; the absence counted up to the disconnect.
      expect((await owner.get(`/api/admin/events/${event.id}`)).data.live).toBeNull();
      expect((await sql`SELECT status FROM runs WHERE event_id = ${event.id}`)[0].status).toBe('paused');
      const awayMs = Number((await sql`SELECT away_ms FROM team_away WHERE team_id = ${eagles.id}`)[0].away_ms);
      expect(awayMs).toBeGreaterThanOrEqual(15_000);
      expect(awayMs).toBeLessThan(17_000);
      const audit = await sql`SELECT action FROM admin_audit_log WHERE event_id = ${event.id}`;
      expect(audit.map((r: { action: string }) => r.action)).toEqual(['event.disconnect_all']);

      // Nothing is open now, so there's nothing to disconnect.
      expect((await owner.post(`/api/admin/events/${event.id}/disconnect`)).status).toBe(400);

      // Reconnect: a team comes back with its device token and the event is set up again from the database.
      const team = await reconnectTeam(1);
      expect(team.latest('RUN_STATUS')!.status).toBe('paused');
      const item = promptItem(team);
      expect(item.endsAt).toBeNull();
      expect(item.pausedMs).toBeGreaterThan(50_000);
      expect((await owner.get(`/api/admin/events/${event.id}`)).data.live.runStatus).toBe('paused');
    });
  });

  describe('items built by the server (#95)', () => {
    test('slides and each step of a question come from the database', async () => {
      const { host, presenter, teams, event, show } = await open({ teams: 1, settings: { earlyNext: true } });
      const [, , q3] = event.questionIds;

      // The title is the first slide (#25).
      await show({ type: 'slide', id: event.slideIds[0]! });
      await presenter.waitFor('ACTIVE_ITEM', (m) => m.activeItem?.type === 'slide');
      expect(presenter.latest('ACTIVE_ITEM')!.activeItem).toEqual({
        type: 'slide',
        id: event.slideIds[0]!,
        number: 1,
        content: 'PATHFINDER BIBLE EXPERIENCE\n\nDaniel 1–6 · Practice round'
      });

      await show({ type: 'slide', id: event.slideIds[2]! });
      const slide = await teams[0]!.waitFor(
        'ACTIVE_ITEM',
        (m) => m.activeItem?.type === 'slide' && m.activeItem.number === 3
      );
      expect(slide.activeItem).toEqual({
        type: 'slide',
        id: event.slideIds[2]!,
        number: 3,
        content: expect.stringContaining('## Rules')
      });

      // Reading: the prompt in every language, no answers, no timer.
      await show({ type: 'question', id: q3!, phase: 'reading' });
      const reading = (await presenter.waitFor('ACTIVE_ITEM', isItem(q3!, 'reading'))).activeItem;
      expect(reading).toMatchObject({ number: 3, questionType: 'TF', maxPoints: 1, seconds: 20 });
      expect(reading).not.toHaveProperty('answers');
      expect(reading?.type === 'question' && reading.translations.map((t) => t.languageCode).sort()).toEqual([
        'en',
        'es'
      ]);

      // Prompt: open for answers, with a deadline.
      await show({ type: 'question', id: q3!, phase: 'prompt' });
      const prompt = (await teams[0]!.waitFor('ACTIVE_ITEM', isItem(q3!, 'prompt'))).activeItem;
      expect(prompt).toMatchObject({ locked: false, isTimeUp: false, answers: {} });
      expect(prompt?.type === 'question' && prompt.phase === 'prompt' && prompt.translations[0]!.prompt).toContain(
        'den of lions'
      );

      // Answer: the key and clarification in every language.
      await show({ type: 'question', id: q3!, phase: 'answer' });
      const answer = (await presenter.waitFor('ACTIVE_ITEM', isItem(q3!, 'answer'))).activeItem;
      expect(answer?.type === 'question' && answer.phase === 'answer' && answer.translations).toContainEqual({
        languageCode: 'en',
        answer: 'true',
        clarification: 'Daniel 6:16'
      });

      // Back to nothing on screen.
      await show(null);
      await host.waitFor('ACTIVE_ITEM', (m) => m.activeItem === null);
    });

    test('an item the event doesn’t have is refused', async () => {
      const { host } = await open({ teams: 0 });
      const other = await otherEvent();

      for (const item of [
        { type: 'slide', id: 'nope' },
        { type: 'slide', id: other.slideIds[0] },
        { type: 'question', id: 'nope', phase: 'prompt' },
        { type: 'question', id: other.questionIds[0], phase: 'reading' }
      ]) {
        const ack = await host.send({ type: 'SET_ACTIVE_ITEM', item });
        expect(ack).toMatchObject({ ok: false, error: 'That item isn’t in this event any more. Reload the page.' });
      }
    });

    test('moving from a question’s answer to the next question locks it', async () => {
      const { host, event, show } = await open({ teams: 0 });
      const [q1, q2] = event.questionIds;

      await show({ type: 'question', id: q1!, phase: 'answer' });
      await show({ type: 'question', id: q2!, phase: 'reading' });
      await host.waitFor('QUESTION_LOCKED', (m) => m.questionId === q1 && m.locked);
      expect((await sql`SELECT locked FROM questions WHERE id = ${q1}`)[0].locked).toBe(true);
    });

    // The Run page's navigator (#24): the host jumps to any question or step.
    test('a jump goes anywhere; leaving an open question locks it, and jumping back never unlocks it', async () => {
      const { host, teams, event, show, openQuestion } = await open({ teams: 1 });
      const [q1, q2, q3] = event.questionIds;
      const locked = async (id: string) => (await sql`SELECT locked FROM questions WHERE id = ${id}`)[0].locked;

      // Straight to question 2 open for answers: its full timer starts and the team can answer.
      await openQuestion(2);
      await teams[0]!.waitFor(
        'ACTIVE_ITEM',
        isItem(q2!, 'prompt', (i) => 'endsAt' in i && i.endsAt !== null)
      );
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days' })).ok).toBe(true);
      expect(await locked(q1!)).toBe(false);

      // Back to the title slide: question 2 locks.
      await show({ type: 'slide', id: event.slideIds[0]! });
      await host.waitFor('QUESTION_LOCKED', (m) => m.questionId === q2 && m.locked);
      expect(await locked(q2!)).toBe(true);

      // Back to question 2 open for answers: still locked, no timer, answers refused.
      await openQuestion(2);
      const reopened = promptItem(host);
      expect(reopened).toMatchObject({ locked: true, endsAt: null });
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Eleven' })).ok).toBe(false);

      // A question's own steps don't lock it: question 3 open, then back to its reading.
      await openQuestion(3);
      await show({ type: 'question', id: q3!, phase: 'reading' });
      expect(await locked(q3!)).toBe(false);

      // Its answer, then a slide: locked.
      await show({ type: 'question', id: q3!, phase: 'answer' });
      await show({ type: 'slide', id: event.slideIds[1]! });
      await host.waitFor('QUESTION_LOCKED', (m) => m.questionId === q3 && m.locked);
    });

    test('the host locks and unlocks a question that isn’t live; the live one carries on', async () => {
      const { host, teams, event, openQuestion } = await open({ teams: 1 });
      const [q1, q2] = event.questionIds;
      const locked = async (id: string) => (await sql`SELECT locked FROM questions WHERE id = ${id}`)[0].locked;
      const team = teams[0]!;

      await openQuestion(1);

      // Question 2 locks from the outline (#24); question 1 stays live and open for answers.
      await host.ok({ type: 'SET_QUESTION_LOCKED', questionId: q2, locked: true });
      await host.waitFor('QUESTION_LOCKED', (m) => m.questionId === q2 && m.locked);
      expect(await locked(q2!)).toBe(true);
      expect(promptItem(host)).toMatchObject({ id: q1, locked: false });
      expect((await team.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days' })).ok).toBe(true);

      // Unlocking it doesn't make it live.
      await host.ok({ type: 'SET_QUESTION_LOCKED', questionId: q2, locked: false });
      await host.waitFor('QUESTION_LOCKED', (m) => m.questionId === q2 && !m.locked);
      expect(await locked(q2!)).toBe(false);
      expect(promptItem(host)).toMatchObject({ id: q1, locked: false });

      // Locked again, then opened: no timer, and answers are refused.
      await host.ok({ type: 'SET_QUESTION_LOCKED', questionId: q2, locked: true });
      await openQuestion(2);
      expect(promptItem(host)).toMatchObject({ id: q2, locked: true, endsAt: null });
      expect((await team.send({ type: 'SUBMIT_ANSWER', answer: 'Eleven' })).ok).toBe(false);
    });

    test('an edit to an unanswered question on screen reaches every screen; an answered one keeps its prompt', async () => {
      const { host, presenter, judge, teams, owner, event, openQuestion } = await open({ teams: 2 });
      const [q1] = event.questionIds;

      await openQuestion(1);
      const before = promptItem(host);

      for (const c of [host, presenter, judge, ...teams]) c.mark();
      const edited = await owner.patch(`/api/questions/translations/${q1}-en`, { prompt: 'Edited: how many days?' });
      expect(edited.status).toBe(200);

      for (const c of [host, presenter, ...teams.slice(0, 1)]) {
        await c.waitFor(
          'ACTIVE_ITEM',
          isItem(
            q1!,
            'prompt',
            (i) =>
              'translations' in i && i.translations.some((t) => 'prompt' in t && t.prompt === 'Edited: how many days?')
          )
        );
      }

      // The open question keeps its timer.
      expect(promptItem(host).endsAt).toBe(before.endsAt);
      // Hosts and judges get the question as the Run and Grade pages list it.
      for (const c of [host, judge]) {
        const changed = await c.waitFor('QUESTION_CHANGED', (m) => m.questionId === q1);
        expect(changed.question?.translations.find((t) => t.languageCode === 'en')?.prompt).toBe(
          'Edited: how many days?'
        );
      }

      // Once a team answers, the prompt is frozen.
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days' })).ok).toBe(true);
      const refused = await owner.patch(`/api/questions/translations/${q1}-en`, { prompt: 'Another edit' });
      expect(refused.status).toBeGreaterThanOrEqual(400);
      expect(refused.data.error).toContain('only its answer key can be corrected');
    });
  });

  describe('answers', () => {
    test('an answer is saved before its ACK, shown to hosts, and each team sees only its own', async () => {
      const { host, presenter, judge, teams, event, openQuestion } = await open();
      const [q1] = event.questionIds;
      const [team1, team2] = event.teams;

      await openQuestion(1);

      const ack = await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days', questionId: q1 });
      expect(ack.ok).toBe(true);
      // Written by the time the ACK arrives.
      expect(await answerRows(q1!)).toEqual([
        { team_id: team1!.id, answer: 'Ten days', auto_points_awarded: null, points_awarded: null }
      ]);

      for (const c of [host, presenter, judge]) {
        await c.waitFor(
          'ACTIVE_ITEM',
          isItem(q1!, 'prompt', (i) => 'answers' in i && i.answers[team1!.id]?.answerText === 'Ten days')
        );
      }

      await teams[0]!.waitFor(
        'ACTIVE_ITEM',
        isItem(q1!, 'prompt', (i) => 'answers' in i && !!i.answers[team1!.id]?.answerId)
      );

      // Team 2 answers too; neither team gets the other's answer.
      expect((await teams[1]!.send({ type: 'SUBMIT_ANSWER', answer: 'Seven days' })).ok).toBe(true);
      for (const [i, team] of teams.entries()) {
        await team.sync();
        for (const message of team.all('ACTIVE_ITEM')) {
          const answers = message.activeItem && 'answers' in message.activeItem ? message.activeItem.answers : {};
          expect(Object.keys(answers).every((id) => id === event.teams[i]!.id)).toBe(true);
        }
      }

      expect(promptItem(host).answers[team2!.id]?.answerText).toBe('Seven days');
    });

    test('a newer answer replaces the older one: one answer per team per question', async () => {
      const { teams, event, openQuestion } = await open({ teams: 1 });
      const [q1] = event.questionIds;

      await openQuestion(1);
      await teams[0]!.ok({ type: 'SUBMIT_ANSWER', answer: 'Seven days' });
      await teams[0]!.ok({ type: 'SUBMIT_ANSWER', answer: 'Ten days' });

      expect((await answerRows(q1!)).map((r: { answer: string }) => r.answer)).toEqual(['Ten days']);
    });

    test('answers are refused unless the question is open, current and unlocked', async () => {
      const { host, teams, event, show, openQuestion } = await open({ teams: 1, settings: { earlyNext: true } });
      const [q1, q2] = event.questionIds;
      const team = teams[0]!;

      // Nothing on screen, then the question being read.
      expect(await team.send({ type: 'SUBMIT_ANSWER', answer: 'x' })).toMatchObject({
        ok: false,
        error: 'The question isn’t open for answers right now.'
      });
      await show({ type: 'question', id: q1!, phase: 'reading' });
      expect((await team.send({ type: 'SUBMIT_ANSWER', answer: 'x' })).ok).toBe(false);

      // An answer meant for another question (one queued while offline, #50).
      await openQuestion(1);
      expect(await team.send({ type: 'SUBMIT_ANSWER', answer: 'x', questionId: q2 })).toMatchObject({
        ok: false,
        error: 'That question has closed: your answer wasn’t saved.'
      });

      // Locked by the host.
      await host.ok({ type: 'SET_QUESTION_LOCKED', questionId: q1, locked: true });
      expect(await team.send({ type: 'SUBMIT_ANSWER', answer: 'x' })).toMatchObject({
        ok: false,
        error: 'The host locked the question: your answer wasn’t saved.'
      });

      // The answer step.
      await host.ok({ type: 'SET_QUESTION_LOCKED', questionId: q1, locked: false });
      await show({ type: 'question', id: q1!, phase: 'answer' });
      expect((await team.send({ type: 'SUBMIT_ANSWER', answer: 'x' })).ok).toBe(false);

      expect(await answerRows(q1!)).toHaveLength(0);
    });

    test('writes are scoped to the connected event (#43)', async () => {
      const { host, judge, event } = await open({ teams: 0 });
      const other = await otherEvent();

      // Another event's answer, from a run of that event.
      const otherRun = await openLiveRun(server.url, { teams: 1 });
      try {
        await otherRun.openQuestion(1);
        await otherRun.teams[0]!.ok({ type: 'SUBMIT_ANSWER', answer: 'Ten days' });
        const teamId = otherRun.event.teams[0]!.id;
        const answered = await otherRun.host.waitFor(
          'ACTIVE_ITEM',
          (m) => !!(m.activeItem && 'answers' in m.activeItem && m.activeItem.answers[teamId]?.answerId)
        );
        const answerId = (answered.activeItem as ReturnType<typeof promptItem>).answers[teamId]!.answerId;

        expect(await judge.send({ type: 'UPDATE_POINTS', answerId, points: 1 })).toMatchObject({
          ok: false,
          error: 'That answer isn’t in this event.'
        });
        expect((await answerRows(otherRun.event.questionIds[0]!))[0].points_awarded).toBeNull();
      } finally {
        await otherRun.close();
      }

      for (const message of [
        { type: 'SET_QUESTION_LOCKED', questionId: other.questionIds[0], locked: true },
        { type: 'DISCONNECT_TEAM', teamId: other.teams[0]!.id },
        { type: 'RENEW_JOIN_CODE', teamId: other.teams[0]!.id }
      ]) {
        expect((await host.send(message)).ok).toBe(false);
      }

      expect((await judge.send({ type: 'LOCK_QUESTION', questionId: other.questionIds[0] })).ok).toBe(false);
      const [otherQuestion] = await sql`SELECT locked FROM questions WHERE id = ${other.questionIds[0]}`;
      expect(otherQuestion).toEqual({ locked: false });
      const [otherTeam] = await sql`SELECT join_code FROM teams WHERE id = ${other.teams[0]!.id}`;
      expect(otherTeam.join_code).toBe(other.teams[0]!.joinCode);
      expect(event.id).not.toBe(other.id);
    });
  });

  describe('timer (#47)', () => {
    test('opening a question sets its deadline; time-up after the grace period refuses answers', async () => {
      const { host, presenter, teams, event, openQuestion } = await open({ teams: 1, seconds: 1, gracePeriod: 1 });
      const [q1] = event.questionIds;
      const before = Date.now();

      await openQuestion(1);
      const { endsAt } = promptItem(host);
      expect(endsAt).toBeGreaterThanOrEqual(before + 1000);
      expect(endsAt).toBeLessThanOrEqual(Date.now() + 1000);

      // Past the deadline but within the grace period: still accepted.
      await Bun.sleep(endsAt! - Date.now() + 100);
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days' })).ok).toBe(true);

      // The grace period over: every screen is told, and answers are refused.
      for (const c of [host, presenter, teams[0]!]) {
        await c.waitFor(
          'ACTIVE_ITEM',
          isItem(q1!, 'prompt', (i) => 'isTimeUp' in i && i.isTimeUp),
          3000
        );
      }

      expect(await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Later' })).toMatchObject({
        ok: false,
        error: 'Time is up: your answer wasn’t saved.'
      });
      expect((await answerRows(q1!))[0].answer).toBe('Ten days');
      // Saved, so a restart keeps it.
      const [runRow] = await sql`SELECT active_item FROM runs WHERE event_id = ${event.id}`;
      expect(runRow.active_item).toMatchObject({ id: q1, isTimeUp: true });
    });

    test('pausing keeps the time left and resuming sets a new deadline for everyone', async () => {
      const { host, presenter, teams, event, openQuestion } = await open({ teams: 1, seconds: 10 });
      const [q1] = event.questionIds;

      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
      await openQuestion(1);

      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'paused' });
      const paused = await teams[0]!.waitFor(
        'ACTIVE_ITEM',
        isItem(q1!, 'prompt', (i) => 'pausedMs' in i && i.pausedMs !== null)
      );
      const pausedItem = paused.activeItem as ReturnType<typeof promptItem>;
      expect(pausedItem.endsAt).toBeNull();
      expect(pausedItem.pausedMs).toBeGreaterThan(9000);
      expect(pausedItem.pausedMs).toBeLessThanOrEqual(10_000);

      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
      const resumed = await presenter.waitFor(
        'ACTIVE_ITEM',
        isItem(q1!, 'prompt', (i) => 'endsAt' in i && i.endsAt !== null && i.pausedMs === null)
      );
      const resumedItem = resumed.activeItem as ReturnType<typeof promptItem>;
      expect(resumedItem.endsAt! - Date.now()).toBeGreaterThan(pausedItem.pausedMs! - 500);
      expect(resumedItem.endsAt! - Date.now()).toBeLessThanOrEqual(pausedItem.pausedMs!);
    });

    test('the host can restart or remove the timer', async () => {
      const { host, teams, event, openQuestion, show } = await open({ teams: 1, seconds: 1 });
      const [q1] = event.questionIds;

      // Only while a question is open for answers.
      expect((await host.send({ type: 'START_TIMER' })).ok).toBe(false);

      await openQuestion(1);
      await host.waitFor(
        'ACTIVE_ITEM',
        isItem(q1!, 'prompt', (i) => 'isTimeUp' in i && i.isTimeUp),
        3000
      );

      // Restarting gives the full time again, and answers are accepted.
      await host.ok({ type: 'START_TIMER' });
      expect(promptItem(host)).toMatchObject({ isTimeUp: false });
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days' })).ok).toBe(true);

      // No time limit: still open after the second has passed.
      await host.ok({ type: 'REMOVE_TIMER' });
      expect(promptItem(host)).toMatchObject({ endsAt: null, pausedMs: null, isTimeUp: false });
      await Bun.sleep(1200);
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Still ten days' })).ok).toBe(true);

      await show(null);
    });

    test('the host can restart the timer at a custom value (#21)', async () => {
      const { host, presenter, teams, event, openQuestion } = await open({ teams: 1, seconds: 30, gracePeriod: 1 });
      const [q1] = event.questionIds;

      await openQuestion(1);

      // Out of range or not a whole number: refused, and the timer is untouched.
      const { endsAt: fullEndsAt } = promptItem(host);
      for (const seconds of [0, 3601, 1.5]) {
        expect((await host.send({ type: 'START_TIMER', seconds })).ok).toBe(false);
      }
      expect(promptItem(host).endsAt).toBe(fullEndsAt);

      // 1 second instead of 30: every screen gets the new deadline, with the run's grace period.
      const before = Date.now();
      await host.ok({ type: 'START_TIMER', seconds: 1 });
      const { endsAt, gracePeriod } = promptItem(host);
      expect(endsAt).toBeGreaterThanOrEqual(before + 1000);
      expect(endsAt).toBeLessThanOrEqual(Date.now() + 1000);
      expect(gracePeriod).toBe(1);
      await presenter.waitFor(
        'ACTIVE_ITEM',
        isItem(q1!, 'prompt', (i) => 'endsAt' in i && i.endsAt === endsAt)
      );

      // Answers are taken past the new deadline, within the grace period, then refused once it's over.
      await Bun.sleep(endsAt! - Date.now() + 100);
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days' })).ok).toBe(true);
      await teams[0]!.waitFor(
        'ACTIVE_ITEM',
        isItem(q1!, 'prompt', (i) => 'isTimeUp' in i && i.isTimeUp),
        3000
      );
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Later' })).ok).toBe(false);

      // A restart at a custom value after time-up opens it again.
      await host.ok({ type: 'START_TIMER', seconds: 20 });
      expect(promptItem(host)).toMatchObject({ isTimeUp: false });
      expect(promptItem(host).endsAt).toBeGreaterThan(Date.now() + 19000);
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Again' })).ok).toBe(true);
    });
  });

  describe('pausing the timer only (#21)', () => {
    test('the host pauses and resumes the countdown; the run’s pause and resume leave it paused', async () => {
      const { host, presenter, teams, event, openQuestion } = await open({ teams: 1, seconds: 30, gracePeriod: 1 });
      const [q1] = event.questionIds;

      // Nothing to pause or resume before a question is open.
      expect((await host.send({ type: 'PAUSE_TIMER' })).ok).toBe(false);

      await openQuestion(1);
      expect((await host.send({ type: 'RESUME_TIMER' })).ok).toBe(false);

      // Paused: the time left is kept, every screen gets it, and answers are still taken.
      await host.ok({ type: 'PAUSE_TIMER' });
      const paused = promptItem(host);
      expect(paused).toMatchObject({ endsAt: null, timerPaused: true, isTimeUp: false });
      expect(paused.pausedMs).toBeGreaterThan(28000);
      expect(paused.pausedMs).toBeLessThanOrEqual(30000);
      await presenter.waitFor(
        'ACTIVE_ITEM',
        isItem(q1!, 'prompt', (i) => 'timerPaused' in i && !!i.timerPaused)
      );
      expect((await host.send({ type: 'PAUSE_TIMER' })).ok).toBe(false);
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days' })).ok).toBe(true);

      // Pausing and resuming the run doesn't restart it.
      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'paused' });
      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
      expect(promptItem(host)).toMatchObject({ endsAt: null, pausedMs: paused.pausedMs, timerPaused: true });

      // Resumed: a new deadline the time left from now.
      const before = Date.now();
      await host.ok({ type: 'RESUME_TIMER' });
      const resumed = promptItem(host);
      expect(resumed).toMatchObject({ pausedMs: null, timerPaused: false });
      expect(resumed.endsAt).toBeGreaterThanOrEqual(before + paused.pausedMs!);
      expect(resumed.endsAt).toBeLessThanOrEqual(Date.now() + paused.pausedMs!);

      // Resumed while the run is paused: it waits for the run.
      await host.ok({ type: 'PAUSE_TIMER' });
      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'paused' });
      await host.ok({ type: 'RESUME_TIMER' });
      expect(promptItem(host)).toMatchObject({ endsAt: null, timerPaused: false });
      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
      expect(promptItem(host).endsAt).toBeGreaterThan(Date.now() + 25000);

      // Once the countdown reaches 0, the grace period can't be paused.
      await host.ok({ type: 'START_TIMER', seconds: 1 });
      await Bun.sleep(promptItem(host).endsAt! - Date.now() + 50);
      expect((await host.send({ type: 'PAUSE_TIMER' })).ok).toBe(false);
    });
  });

  describe('ending the timer (#21)', () => {
    test('the host ends the time now, grace period included, with or without a time limit', async () => {
      const { host, presenter, teams, event, openQuestion } = await open({ teams: 1, seconds: 30, gracePeriod: 5 });
      const [q1] = event.questionIds;

      expect((await host.send({ type: 'END_TIMER' })).ok).toBe(false);

      // With 30 s left and a 5 s grace period: time is up at once, on every screen, and answers are refused. It
      // doesn't auto-advance, even with auto-advance on: the prompt stays.
      await host.ok({ type: 'UPDATE_SETTINGS', settings: { autoAdvance: true } });
      await openQuestion(1);
      await host.ok({ type: 'END_TIMER' });
      await host.sync();
      expect(promptItem(host)).toMatchObject({ isTimeUp: true, pausedMs: null });
      await teams[0]!.waitFor(
        'ACTIVE_ITEM',
        isItem(q1!, 'prompt', (i) => 'isTimeUp' in i && i.isTimeUp)
      );
      await presenter.waitFor(
        'ACTIVE_ITEM',
        isItem(q1!, 'prompt', (i) => 'isTimeUp' in i && i.isTimeUp)
      );
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days' })).ok).toBe(false);
      expect((await host.send({ type: 'END_TIMER' })).ok).toBe(false);

      // No time limit: ending it closes the question too.
      await host.ok({ type: 'REMOVE_TIMER' });
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days' })).ok).toBe(true);
      await host.ok({ type: 'END_TIMER' });
      expect(promptItem(host)).toMatchObject({ isTimeUp: true });
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Later' })).ok).toBe(false);
    });
  });

  describe('settings (#23)', () => {
    test('a host changes settings: every host screen gets them, and they’re saved', async () => {
      const { host, presenter, judge, teams, owner, event, baseUrl } = await open({ teams: 1 });
      const otherHost = await LiveClient.connect(baseUrl, 'host', { eventId: event.id, cookie: owner.cookie });

      try {
        await otherHost.waitFor('SETTINGS');
        otherHost.mark();
        await host.ok({ type: 'UPDATE_SETTINGS', settings: { autoLock: false, awayDetection: true } });

        const expected = { autoLock: false, awayDetection: true, timers: true, gracePeriod: 0, awayGracePeriod: 5 };
        expect(host.latest('SETTINGS')!.settings).toMatchObject(expected);
        expect((await otherHost.waitFor('SETTINGS')).settings).toMatchObject(expected);

        // Only hosts get them.
        for (const client of [presenter, judge, teams[0]!]) {
          await client.sync();
          expect(client.latest('SETTINGS')).toBeUndefined();
        }

        const [row] = await sql`SELECT settings FROM runs WHERE event_id = ${event.id}`;
        expect(row.settings).toMatchObject(expected);

        // The Run page loads them too.
        const { data } = await owner.get<{ run: { settings: object } }>(`/api/events/${event.id}/run`);
        expect(data.run.settings).toMatchObject(expected);
      } finally {
        otherHost.close();
      }
    });

    test('auto-lock off: moving on leaves a question unlocked; Complete locks every answered question', async () => {
      const { host, judge, teams, event, show, openQuestion } = await open({
        teams: 1,
        settings: { autoLock: false, earlyNext: true }
      });
      const [q1, q2, q3] = event.questionIds;
      const locked = async () =>
        (await sql`SELECT id FROM questions WHERE event_id = ${event.id} AND locked ORDER BY number`).map(
          (row: { id: string }) => row.id
        );

      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
      await openQuestion(1);
      await teams[0]!.ok({ type: 'SUBMIT_ANSWER', answer: 'Ten days' });
      await show({ type: 'question', id: q1!, phase: 'answer' });
      await show({ type: 'question', id: q2!, phase: 'reading' });
      await show({ type: 'question', id: q3!, phase: 'reading' });

      await host.sync();
      expect(host.all('QUESTION_LOCKED')).toHaveLength(0);
      expect(await locked()).toEqual([]);

      // Question 2 has no answers and isn't on screen; question 3 is on screen.
      judge.mark();
      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'completed' });
      await judge.waitFor('QUESTION_LOCKED', (m) => m.questionId === q1 && m.locked);
      await judge.waitFor('QUESTION_LOCKED', (m) => m.questionId === q3 && m.locked);
      expect(await locked()).toEqual([q1, q3]);
    });

    test('the completion message (#115): on every page, edited any time; turned off, the item on screen stays', async () => {
      const { host, presenter, teams, openQuestion } = await open({ teams: 1 });
      const team = teams[0]!;

      // Every screen gets it on connect: the default message, shown once the event is completed.
      for (const client of [host, presenter, team]) {
        expect(client.latest('COMPLETION')!.completion).toEqual({
          message: 'The event is completed.\nThank you!',
          show: true
        });
      }

      // Saved before the event ends: every page gets the new message; an empty one is refused.
      await host.ok({ type: 'UPDATE_SETTINGS', settings: { completionMessage: '  See you next year!  ' } });

      for (const client of [presenter, team]) {
        await client.waitFor('COMPLETION', (m) => m.completion.message === 'See you next year!');
      }

      expect(await host.send({ type: 'UPDATE_SETTINGS', settings: { completionMessage: ' ' } })).toMatchObject({
        ok: false
      });

      // Turned off: every page keeps the item on screen when the event completes.
      await host.ok({ type: 'UPDATE_SETTINGS', settings: { showCompletionMessage: false } });
      await team.waitFor('COMPLETION', (m) => !m.completion.show);
      await presenter.waitFor('COMPLETION', (m) => !m.completion.show);

      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'in_progress' });
      await openQuestion(1);
      await host.ok({ type: 'UPDATE_RUN_STATUS', status: 'completed' });
      await team.waitFor('RUN_STATUS', (m) => m.status === 'completed');
      expect(team.latest('ACTIVE_ITEM')!.activeItem).toMatchObject({ type: 'question', number: 1 });

      // Settings that don't touch it send nothing; a page that connects later gets it too.
      presenter.mark();
      await host.ok({ type: 'UPDATE_SETTINGS', settings: { gracePeriod: 3 } });
      await presenter.sync();
      expect(presenter.all('COMPLETION')).toHaveLength(0);
      expect((await run!.reconnectTeam(1)).latest('COMPLETION')!.completion).toEqual({
        message: 'See you next year!',
        show: false
      });
    });

    test('a judge can lock a question that isn’t open for answers', async () => {
      const { host, judge, event, openQuestion } = await open({ teams: 0, settings: { autoLock: false } });
      const [q1, q2] = event.questionIds;

      await openQuestion(2);
      expect(await judge.send({ type: 'LOCK_QUESTION', questionId: q2 })).toMatchObject({
        ok: false,
        error: 'Teams are answering this question right now. The host can lock it.'
      });

      await judge.ok({ type: 'LOCK_QUESTION', questionId: q1 });
      await host.waitFor('QUESTION_LOCKED', (m) => m.questionId === q1 && m.locked);
      expect((await sql`SELECT locked FROM questions WHERE id = ${q1}`)[0].locked).toBe(true);

      expect((await judge.send({ type: 'LOCK_QUESTION', questionId: 'nope' })).ok).toBe(false);
    });

    test('question timers off: questions open with no time limit, and Restart Timer still starts one', async () => {
      const { host, teams, event, openQuestion, show } = await open({
        teams: 1,
        seconds: 1,
        settings: { timers: false }
      });
      const [q1] = event.questionIds;

      await openQuestion(1);
      expect(promptItem(host)).toMatchObject({ endsAt: null, pausedMs: null, isTimeUp: false });
      await Bun.sleep(1200);
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Ten days' })).ok).toBe(true);

      // No time running, so the answer can follow at once.
      await show({ type: 'question', id: q1!, phase: 'answer' });

      await openQuestion(1);
      await host.ok({ type: 'START_TIMER' });
      expect(promptItem(host).endsAt).not.toBeNull();
    });

    test('Next before time is up: refused by default, allowed once the host allows it', async () => {
      const { host, event, openQuestion, show } = await open({ teams: 0 });
      const [q1] = event.questionIds;
      const answer = { type: 'question', id: q1!, phase: 'answer' } as const;

      await openQuestion(1);
      expect(await host.send({ type: 'SET_ACTIVE_ITEM', item: answer })).toMatchObject({
        ok: false,
        error: 'Teams still have time to answer. Wait until the time is up, or allow Next before time is up.'
      });
      expect(promptItem(host).id).toBe(q1!);

      // Going back is fine.
      await show({ type: 'question', id: q1!, phase: 'reading' });
      await openQuestion(1);

      await host.ok({ type: 'UPDATE_SETTINGS', settings: { earlyNext: true } });
      await show(answer);
      await host.waitFor('ACTIVE_ITEM', isItem(q1!, 'answer'));
    });

    test('the grace period applies from the next question opened, not a running one', async () => {
      const { host, teams, event, openQuestion } = await open({ teams: 1, seconds: 1, gracePeriod: 0 });
      const [q1, q2] = event.questionIds;

      await openQuestion(1);
      expect(promptItem(host).gracePeriod).toBe(0);

      // Lengthened while question 1 runs: its time-up stays where it was.
      await host.ok({ type: 'UPDATE_SETTINGS', settings: { gracePeriod: 3 } });
      await host.waitFor(
        'ACTIVE_ITEM',
        isItem(q1!, 'prompt', (i) => 'isTimeUp' in i && i.isTimeUp),
        2500
      );

      // Question 2 gets it: still taking answers just after its time is up.
      await openQuestion(2);
      const { endsAt, gracePeriod } = promptItem(teams[0]!);
      expect(gracePeriod).toBe(3);
      await Bun.sleep(endsAt! - Date.now() + 300);
      expect((await teams[0]!.send({ type: 'SUBMIT_ANSWER', answer: 'Seven' })).ok).toBe(true);
      expect(promptItem(host)).toMatchObject({ id: q2, isTimeUp: false });
    });

    test('auto-advance shows the answer once the grace period ends', async () => {
      const { presenter, teams, event, openQuestion } = await open({
        teams: 1,
        seconds: 1,
        gracePeriod: 1,
        settings: { autoAdvance: true }
      });
      const [q1] = event.questionIds;

      await openQuestion(1);
      const opened = Date.now();

      for (const c of [presenter, teams[0]!]) {
        await c.waitFor('ACTIVE_ITEM', isItem(q1!, 'answer'), 4000);
      }

      expect(Date.now() - opened).toBeGreaterThanOrEqual(1900);
      const [row] = await sql`SELECT active_item FROM runs WHERE event_id = ${event.id}`;
      expect(row.active_item).toMatchObject({ id: q1, phase: 'answer' });
    });
  });
});
