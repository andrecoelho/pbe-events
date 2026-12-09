// Grading in a live run (#78): automatic grades for True/False and Fill in the blank (#64), a judge's points
// winning over them, results adding up (#27), challenges, a corrected answer key regrading (#95), and who graded
// each answer (#106; a question is graded once all its answers are), clearing one question's grades or answers (#96), and judges' assignments (#28). See liveRun.db.test.ts.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { hasLocalDatabase } from '@/server/testing/localDatabase';
import { LiveClient } from '@/server/testing/liveClient';
import { isItem, openLiveRun, type LiveRun } from '@/server/testing/liveRun';
import { startTestServer, type TestServer } from '@/server/testing/testServer';
import type { RunQuestion } from '@/types';
import { sql } from 'bun';

describe.skipIf(!hasLocalDatabase)('live run: grading', () => {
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

  // Every team answers question `n` (1-based), in team order.
  async function answerAll(n: number, answers: (string | boolean)[]) {
    await run!.openQuestion(n);

    for (const [i, answer] of answers.entries()) {
      await run!.teams[i]!.ok({ type: 'SUBMIT_ANSWER', answer });
    }
  }

  // The question's answers as the Grade page loads them, by team number: [answer, auto points, judge's points], for
  // the teams that answered.
  async function grades(n: number) {
    const { data } = await run!.judgeApi.get<{ questions: RunQuestion[] }>(`/api/events/${run!.event.id}/answers`);
    const question = data.questions.find((q) => q.number === n)!;

    return Object.values(question.answers)
      .filter((a) => a.answerId !== null)
      .sort((a, b) => a.teamNumber - b.teamNumber)
      .map((a) => [a.answerText, a.autoPoints, a.points]);
  }

  async function totals() {
    const { data } = await run!.owner.get(`/api/events/${run!.event.id}/results`);

    return data.teams.map((t: { number: number; totalPoints: number }) => [t.number, Number(t.totalPoints)]);
  }

  test('True/False and Fill in the blank answers are graded as they’re saved', async () => {
    run = await openLiveRun(server.url);

    // True/False: one key for every language; a boolean is saved as 'true'/'false'.
    await answerAll(3, [true, 'false', 'true']);
    expect(await grades(3)).toEqual([
      ['true', 1, null],
      ['false', 0, null],
      ['true', 1, null]
    ]);

    // Fill in the blank: one point per blank; case, accents and punctuation don't count. Team 3 answers in Spanish.
    await answerAll(4, ['shadrach | MESHACH | Abednego', 'Shadrach | Misael | Abednego', 'Sadrac | Mesac | Abednego']);
    expect(await grades(4)).toEqual([
      ['shadrach | MESHACH | Abednego', 3, null],
      ['Shadrach | Misael | Abednego', 2, null],
      ['Sadrac | Mesac | Abednego', 3, null]
    ]);

    // Points questions wait for a judge.
    await answerAll(1, ['Ten days', 'Seven', 'Diez días']);
    expect((await grades(1)).map(([, auto]) => auto)).toEqual([null, null, null]);

    expect(await totals()).toEqual([
      [1, 4],
      [2, 2],
      [3, 4]
    ]);
  });

  test('a judge’s points win over the automatic grade, reach every screen, and add up in the results', async () => {
    run = await openLiveRun(server.url);
    const { host, presenter, judge, event, baseUrl, owner } = run;
    const results = await LiveClient.connect(baseUrl, 'results', { eventId: event.id, cookie: owner.cookie });

    try {
      await answerAll(4, ['Shadrach | Meshach | Abednego', 'Shadrach | Misael | Abednego', 'x']);
      await results.waitFor('RESULTS_CHANGED');
      await answerAll(1, ['Ten days', 'Seven', 'Diez días']);

      const q1 = event.questionIds[0]!;
      const q4 = event.questionIds[3]!;
      const { data } = await run.judgeApi.get<{ questions: RunQuestion[] }>(`/api/events/${event.id}/answers`);
      const answerId = (n: number, team: number) =>
        data.questions.find((q) => q.number === n)!.answers[event.teams[team - 1]!.id]!.answerId!;

      // Points: the judge grades every team.
      for (const [team, points] of [
        [1, 1],
        [2, 0],
        [3, 1]
      ] as const) {
        await judge.ok({ type: 'UPDATE_POINTS', answerId: answerId(1, team), points });
      }

      // Fill in the blank: the judge accepts team 2's spelling, overriding its 2 automatic points.
      results.mark();
      await judge.ok({ type: 'UPDATE_POINTS', answerId: answerId(4, 2), points: 3 });
      await results.waitFor('RESULTS_CHANGED');

      // Every manager learns the points and who gave them (#106).
      for (const c of [host, presenter, judge]) {
        await c.waitFor(
          'POINTS_UPDATED',
          (m) =>
            m.questionId === q4 &&
            m.answerId === answerId(4, 2) &&
            m.points === 3 &&
            m.grader?.userId === event.judge.id &&
            m.grader.name === 'Test Judge'
        );
      }

      expect(await grades(4)).toEqual([
        ['Shadrach | Meshach | Abednego', 3, null],
        ['Shadrach | Misael | Abednego', 2, 3],
        ['x', 0, null]
      ]);
      expect(await totals()).toEqual([
        [1, 4],
        [2, 3],
        [3, 1]
      ]);

      // Cleared, the automatic grade counts again, and the answer needs grading again.
      host.mark();
      await judge.ok({ type: 'UPDATE_POINTS', answerId: answerId(4, 2), points: null });
      await host.waitFor('POINTS_UPDATED', (m) => m.answerId === answerId(4, 2) && m.grader === null);
      expect(await totals()).toEqual([
        [1, 4],
        [2, 2],
        [3, 1]
      ]);

      // Points on the question on screen show there too, with the grader; the team sees its points but not who
      // gave them.
      await judge.ok({ type: 'UPDATE_POINTS', answerId: answerId(1, 3), points: 0 });
      const team3 = event.teams[2]!.id;
      await host.waitFor(
        'ACTIVE_ITEM',
        isItem(
          q1,
          'prompt',
          (i) => 'answers' in i && i.answers[team3]?.points === 0 && i.answers[team3]?.grader?.userId === event.judge.id
        )
      );
      await run.teams[2]!.waitFor(
        'ACTIVE_ITEM',
        isItem(
          q1,
          'prompt',
          (i) => 'answers' in i && i.answers[team3]?.points === 0 && i.answers[team3]?.grader === null
        )
      );

      // Confirming an automatic grade is giving its points: the judge becomes its grader, and Results hear of it.
      results.mark();
      await judge.ok({ type: 'UPDATE_POINTS', answerId: answerId(4, 1), points: 3 });
      await host.waitFor(
        'POINTS_UPDATED',
        (m) => m.answerId === answerId(4, 1) && m.points === 3 && m.grader?.userId === event.judge.id
      );
      await results.waitFor('RESULTS_CHANGED');
    } finally {
      results.close();
    }
  });

  test('a team challenges while the answer is shown', async () => {
    run = await openLiveRun(server.url, { teams: 2, settings: { earlyNext: true } });
    const { host, teams, event, show } = run;
    const q1 = event.questionIds[0]!;

    await answerAll(1, ['Ten days']);
    expect((await teams[0]!.send({ type: 'SUBMIT_CHALLENGE', questionId: q1, challenged: true })).ok).toBe(false);

    await show({ type: 'question', id: q1, phase: 'answer' });
    await teams[0]!.ok({ type: 'SUBMIT_CHALLENGE', questionId: q1, challenged: true });
    await host.waitFor(
      'ACTIVE_ITEM',
      isItem(q1, 'answer', (i) => 'answers' in i && i.answers[event.teams[0]!.id]?.challenged === true)
    );

    // Team 2 didn't answer, so it can't challenge.
    expect(await teams[1]!.send({ type: 'SUBMIT_CHALLENGE', questionId: q1, challenged: true })).toMatchObject({
      ok: false,
      error: 'Your team didn’t answer this question, so there’s nothing to challenge.'
    });
  });

  test('correcting an answered question’s key regrades it, until it is graded', async () => {
    run = await openLiveRun(server.url, { teams: 2 });
    const { judge, host, owner, event } = run;
    const q5 = event.questionIds[4]!;
    const q3 = event.questionIds[2]!;

    // The key says Nebuchadnezzar; team 1 spells it the way the organizers meant to accept.
    await answerAll(5, ['Nebuchadrezzar', 'Nebuchadnezzar']);
    expect((await grades(5)).map(([, auto]) => auto)).toEqual([0, 1]);

    host.mark();
    const corrected = await owner.patch(`/api/questions/translations/${q5}-en`, { answer: 'Nebuchadrezzar' });
    expect(corrected.status).toBe(200);
    await host.waitFor('QUESTION_CHANGED', (m) => m.questionId === q5);
    expect((await grades(5)).map(([, auto]) => auto)).toEqual([1, 0]);

    // True/False: flipping the key regrades both teams.
    await answerAll(3, [true, false]);
    expect((await owner.patch(`/api/questions/${q3}`, { trueFalseAnswer: false })).status).toBe(200);
    expect((await grades(3)).map(([, auto]) => auto)).toEqual([0, 1]);

    // Graded (any answer has a grader, #106): the key can't change any more.
    const { data } = await run.judgeApi.get<{ questions: RunQuestion[] }>(`/api/events/${event.id}/answers`);
    const firstAnswer = data.questions.find((q) => q.id === q5)!.answers[event.teams[0]!.id]!.answerId!;
    await judge.ok({ type: 'UPDATE_POINTS', questionId: q5, answerId: firstAnswer, points: 1 });
    const refused = await owner.patch(`/api/questions/translations/${q5}-en`, { answer: 'Nebuchadnezzar' });
    expect(refused.status).toBe(423);
    expect(refused.data.error).toContain('has been graded');
    expect((await grades(5)).map(([, auto]) => auto)).toEqual([1, 0]);
  });

  test('who graded each answer (#106): several judges, results and the event list', async () => {
    run = await openLiveRun(server.url, { teams: 3 });
    const { judge, judgeApi, admin, owner, event, baseUrl, teams } = run;
    const q1 = event.questionIds[0]!;
    // The admin grades too, from a second Grade screen.
    const judge2 = await LiveClient.connect(baseUrl, 'judge', { eventId: event.id, cookie: admin.cookie });

    try {
      await judge2.waitFor('ACTIVE_ITEM');
      await answerAll(1, ['Ten days', 'Seven', 'Diez días']);

      const answers = async () => {
        const { data } = await judgeApi.get<{ questions: RunQuestion[] }>(`/api/events/${event.id}/answers`);
        return data.questions.find((q) => q.id === q1)!.answers;
      };
      const teamAnswer = async (team: number) => (await answers())[event.teams[team - 1]!.id]!;
      const beingGraded = async () =>
        (await owner.get(`/api/events/${event.id}/results`)).data.questionsBeingGraded as number;
      const progress = async () => {
        const { data } = await owner.get('/api/events');
        return data.events.find((e: { id: string }) => e.id === event.id).progress.questionsGraded as number;
      };

      expect(await beingGraded()).toBe(1);
      expect((await teamAnswer(1)).grader).toBeNull();

      // The admin gives team 1 its points.
      await judge2.ok({ type: 'UPDATE_POINTS', answerId: (await teamAnswer(1)).answerId!, points: 2 });
      expect((await teamAnswer(1)).grader).toMatchObject({ userId: event.admin.id, name: 'Test Admin' });

      // The judge grades team 2: team 1 keeps the admin, team 3 stays ungraded, so the question isn't graded yet.
      await judge.ok({ type: 'UPDATE_POINTS', answerId: (await teamAnswer(2)).answerId!, points: 0 });
      expect((await teamAnswer(1)).grader?.userId).toBe(event.admin.id);
      expect((await teamAnswer(2)).grader).toMatchObject({ userId: event.judge.id, name: 'Test Judge' });
      expect((await teamAnswer(3)).grader).toBeNull();
      expect(await beingGraded()).toBe(1);
      expect(await progress()).toBe(0);

      // The Questions page shows who has graded it so far; the key is locked.
      const editor = await owner.get(`/api/events/${event.id}/questions`);
      expect(editor.data.questions[q1]).toMatchObject({
        answered: true,
        graded: true,
        fullyGraded: false,
        graders: ['Test Admin', 'Test Judge']
      });

      // Team 3 answers again while the question is open: still ungraded. Then the admin grades it.
      await teams[2]!.ok({ type: 'SUBMIT_ANSWER', answer: 'Diez' });
      // Its last answer graded, the question is graded without anyone marking it.
      await judge2.ok({ type: 'UPDATE_POINTS', answerId: (await teamAnswer(3)).answerId!, points: 2 });
      expect(await beingGraded()).toBe(0);
      expect(await progress()).toBe(1);
      expect((await owner.get(`/api/events/${event.id}/questions`)).data.questions[q1]).toMatchObject({
        fullyGraded: true,
        lastGradedAt: expect.any(String)
      });

      // A team's new answer replaces its grade: the question needs grading again.
      await teams[1]!.ok({ type: 'SUBMIT_ANSWER', answer: 'Seven days' });
      expect((await teamAnswer(2)).grader).toBeNull();
      expect(await beingGraded()).toBe(1);
    } finally {
      judge2.close();
    }
  });

  // The admin audit log's entries for one question (#96).
  const auditEntries = (questionId: string) => sql`
    SELECT action, user_email, details FROM admin_audit_log WHERE details->>'questionId' = ${questionId} ORDER BY id
  `;

  test('clearing a question’s grades (#96): judges grade it again and its key can be corrected', async () => {
    run = await openLiveRun(server.url, { teams: 2 });
    const { host, presenter, judge, judgeApi, owner, admin, event, baseUrl } = run;
    const q5 = event.questionIds[4]!;
    const results = await LiveClient.connect(baseUrl, 'results', { eventId: event.id, cookie: owner.cookie });

    try {
      // The key says Nebuchadnezzar. The judge gives team 1 a point and confirms team 2's automatic one.
      await answerAll(5, ['Nebuchadrezzar', 'Nebuchadnezzar']);
      const { data } = await judgeApi.get<{ questions: RunQuestion[] }>(`/api/events/${event.id}/answers`);
      const answerIds = event.teams
        .slice(0, 2)
        .map((t) => data.questions.find((q) => q.id === q5)!.answers[t.id]!.answerId!);
      await judge.ok({ type: 'UPDATE_POINTS', answerId: answerIds[0]!, points: 1 });
      await judge.ok({ type: 'UPDATE_POINTS', answerId: answerIds[1]!, points: 1 });
      expect(await grades(5)).toEqual([
        ['Nebuchadrezzar', 0, 1],
        ['Nebuchadnezzar', 1, 1]
      ]);
      expect((await owner.patch(`/api/questions/translations/${q5}-en`, { answer: 'Nebuchadrezzar' })).status).toBe(
        423
      );

      // Judges can't clear grades; owners and admins can. The Grade page learns which it is.
      expect((await judgeApi.get(`/api/events/${event.id}/answers`)).data.canClearGrades).toBe(false);
      expect((await admin.get(`/api/events/${event.id}/answers`)).data.canClearGrades).toBe(true);
      expect((await judgeApi.delete(`/api/questions/${q5}/grades`)).status).toBe(403);
      expect((await owner.delete('/api/questions/no-such-question/grades')).status).toBe(404);

      for (const c of [host, presenter, judge, results]) c.mark();
      const cleared = await admin.delete(`/api/questions/${q5}/grades`);
      expect(cleared).toMatchObject({ status: 200, data: { cleared: 2 } });

      // Open Grade and Run pages get the question again with its grades gone; the answers and automatic points stay.
      const ungraded = (question: RunQuestion | null) =>
        Object.values(question?.answers ?? {}).every((a) => a.points === null && a.grader === null) &&
        Object.values(question?.answers ?? {}).filter((a) => a.answerId).length === 2;
      for (const c of [host, judge]) {
        await c.waitFor('QUESTION_CHANGED', (m) => m.questionId === q5 && ungraded(m.question));
      }
      // The question is on screen: every page gets it again.
      await presenter.waitFor(
        'ACTIVE_ITEM',
        isItem(q5, 'prompt', (i) => 'answers' in i && Object.values(i.answers).every((a) => a.points === null))
      );
      await results.waitFor('RESULTS_CHANGED');
      expect(await grades(5)).toEqual([
        ['Nebuchadrezzar', 0, null],
        ['Nebuchadnezzar', 1, null]
      ]);
      expect((await owner.get(`/api/events/${event.id}/questions`)).data.questions[q5]).toMatchObject({
        answered: true,
        graded: false
      });

      // The key can be corrected again, which regrades it.
      expect((await owner.patch(`/api/questions/translations/${q5}-en`, { answer: 'Nebuchadrezzar' })).status).toBe(
        200
      );
      expect((await grades(5)).map(([, auto]) => auto)).toEqual([1, 0]);

      expect(await auditEntries(q5)).toEqual([
        {
          action: 'question.clear_grades',
          user_email: event.admin.email,
          details: { questionId: q5, questionNumber: 5, answers: 2 }
        }
      ]);
    } finally {
      results.close();
    }
  });

  test('clearing a question’s answers (#96): teams drop them, the question can be edited and answered again', async () => {
    run = await openLiveRun(server.url, { teams: 2 });
    const { host, judge, judgeApi, owner, event, baseUrl, teams } = run;
    const q1 = event.questionIds[0]!;
    const team1 = event.teams[0]!;
    const results = await LiveClient.connect(baseUrl, 'results', { eventId: event.id, cookie: owner.cookie });

    try {
      await answerAll(1, ['Ten days', 'Seven']);
      const { data } = await judgeApi.get<{ questions: RunQuestion[] }>(`/api/events/${event.id}/answers`);
      await judge.ok({
        type: 'UPDATE_POINTS',
        answerId: data.questions.find((q) => q.id === q1)!.answers[team1.id]!.answerId!,
        points: 2
      });
      expect(await totals()).toEqual([
        [1, 2],
        [2, 0],
        [3, 0]
      ]);
      expect((await owner.patch(`/api/questions/${q1}`, { seconds: 45 })).status).toBe(423);

      // Owners and admins only.
      expect((await judgeApi.delete(`/api/questions/${q1}/answers`)).status).toBe(403);

      for (const c of [host, judge, results, ...teams]) c.mark();
      expect(await owner.delete(`/api/questions/${q1}/answers`)).toMatchObject({ status: 200, data: { cleared: 2 } });

      // Every team's screen drops its saved answer; the Run and Grade pages get the question without answers.
      for (const [i, team] of teams.entries()) {
        const id = event.teams[i]!.id;
        await team.waitFor(
          'ACTIVE_ITEM',
          isItem(q1, 'prompt', (item) => 'answers' in item && !item.answers[id]?.answerId)
        );
      }
      const unanswered = (question: RunQuestion | null) =>
        question !== null && Object.values(question.answers).every((a) => a.answerId === null);
      for (const c of [host, judge]) {
        await c.waitFor('QUESTION_CHANGED', (m) => m.questionId === q1 && unanswered(m.question));
      }
      await results.waitFor('RESULTS_CHANGED');
      expect(await grades(1)).toEqual([]);
      expect(await totals()).toEqual([
        [1, 0],
        [2, 0],
        [3, 0]
      ]);

      // The question can be edited again, and teams can answer it afresh (it's still open).
      expect((await owner.patch(`/api/questions/${q1}`, { seconds: 45 })).status).toBe(200);
      await teams[1]!.ok({ type: 'SUBMIT_ANSWER', answer: 'Ten days' });
      expect(await grades(1)).toEqual([['Ten days', null, null]]);

      expect(await auditEntries(q1)).toEqual([
        {
          action: 'question.clear_answers',
          user_email: event.owner.email,
          details: { questionId: q1, questionNumber: 1, answers: 2 }
        }
      ]);
    } finally {
      results.close();
    }
  });

  test('judge assignments (#28): saved from the Permissions page, the judge’s part on the Grade page', async () => {
    run = await openLiveRun(server.url);

    const { event } = run;
    const path = `/api/events/${event.id}/permissions/assignment`;
    const spanish = (await run.owner.get(`/api/events/${event.id}/permissions`)).data.languages.find(
      (language: { code: string }) => language.code === 'es'
    ).id;

    // Questions that don't exist, and people who aren't judges, are refused.
    expect(
      (await run.owner.put(path, { userId: event.judge.id, questions: '1-9', teamIds: [], languageIds: [] })).data
    ).toEqual({ error: 'There’s no question 9.' });
    expect(
      (await run.owner.put(path, { userId: event.admin.id, questions: '', teamIds: [], languageIds: [] })).status
    ).toBe(400);
    // Judges can't assign themselves.
    expect(
      (await run.judgeApi.put(path, { userId: event.judge.id, questions: '', teamIds: [], languageIds: [] })).status
    ).toBe(403);

    // Saved in its usual form; open Grade pages hear about it.
    run.judge.mark();
    const saved = await run.owner.put(path, {
      userId: event.judge.id,
      questions: '1 - 2, odd',
      teamIds: [event.teams[0]!.id, event.teams[2]!.id],
      languageIds: [spanish]
    });

    expect(saved.data.assignment.questions).toBe('1–2, odd');
    await run.judge.waitFor('ASSIGNMENTS_CHANGED');

    const permissions = (await run.owner.get(`/api/events/${event.id}/permissions`)).data;

    expect(permissions.assignments[event.judge.id]).toEqual({
      questions: '1–2, odd',
      teamIds: [event.teams[0]!.id, event.teams[2]!.id],
      languageIds: [spanish]
    });

    // The judge's part: questions 1, 2, 3 and 5; team 3 only (the Spanish one of the two). No team names.
    const mine = (await run.judgeApi.get(`/api/events/${event.id}/answers`)).data.parts;

    expect(mine.myPart).toEqual({
      questionIds: [event.questionIds[0], event.questionIds[1], event.questionIds[2], event.questionIds[4]],
      teamIds: [event.teams[2]!.id]
    });
    expect(mine.judges).toBeNull();
    expect(JSON.stringify(mine)).not.toContain(event.teams[0]!.name);

    // Owners and admins grade everything, and see every judge's part.
    const theirs = (await run.admin.get(`/api/events/${event.id}/answers`)).data.parts;

    expect(theirs.myPart).toBeNull();
    expect(theirs.judges).toEqual([
      expect.objectContaining({ userId: event.judge.id, hasAssignment: true, part: mine.myPart })
    ]);
  });

  test('judge assignments (#28): clearing a whole assignment gives the judge everything to grade again', async () => {
    run = await openLiveRun(server.url);

    const { event } = run;
    const path = `/api/events/${event.id}/permissions/assignment`;

    await run.owner.put(path, {
      userId: event.judge.id,
      questions: '1',
      teamIds: [event.teams[0]!.id],
      languageIds: []
    });
    expect((await run.judgeApi.get(`/api/events/${event.id}/answers`)).data.parts.myPart).toEqual({
      questionIds: [event.questionIds[0]],
      teamIds: [event.teams[0]!.id]
    });

    // The Permissions page's clear button saves every part empty at once; open Grade pages hear about it.
    run.judge.mark();
    const cleared = await run.owner.put(path, { userId: event.judge.id, questions: '', teamIds: [], languageIds: [] });

    expect(cleared.data.assignment).toEqual({ questions: '', teamIds: [], languageIds: [] });
    await run.judge.waitFor('ASSIGNMENTS_CHANGED');
    expect((await run.owner.get(`/api/events/${event.id}/permissions`)).data.assignments[event.judge.id]).toEqual({
      questions: '',
      teamIds: [],
      languageIds: []
    });

    // Every question and every team again (null: all), and no longer listed as having an assignment.
    expect((await run.judgeApi.get(`/api/events/${event.id}/answers`)).data.parts.myPart).toEqual({
      questionIds: null,
      teamIds: null
    });
    expect((await run.admin.get(`/api/events/${event.id}/answers`)).data.parts.judges).toEqual([
      expect.objectContaining({ userId: event.judge.id, hasAssignment: false })
    ]);
  });

  test('results tiers (#114): saved with the event, open Results screens reload, only managers set them', async () => {
    run = await openLiveRun(server.url);
    const { event, baseUrl, owner, admin, judgeApi } = run;
    const results = await LiveClient.connect(baseUrl, 'results', { eventId: event.id, cookie: owner.cookie });
    const path = `/api/events/${event.id}/results/tiers`;

    try {
      expect((await owner.get(`/api/events/${event.id}/results`)).data.tiers).toEqual({
        reference: null,
        firstPlacePercent: 90,
        secondPlacePercent: 80
      });

      const tiers = { reference: 7, firstPlacePercent: 85, secondPlacePercent: 70 };

      results.mark();
      expect((await admin.put(path, tiers)).status).toBe(200);
      await results.waitFor('RESULTS_CHANGED');
      expect((await owner.get(`/api/events/${event.id}/results`)).data.tiers).toEqual(tiers);

      // Back to the event's max points.
      expect((await owner.put(path, { ...tiers, reference: null })).status).toBe(200);
      expect((await owner.get(`/api/events/${event.id}/results`)).data.tiers.reference).toBeNull();

      // Cutoffs out of order or out of range, a reference of 0, and a judge are all refused.
      for (const bad of [
        { ...tiers, secondPlacePercent: 85 },
        { ...tiers, firstPlacePercent: 100 },
        { ...tiers, secondPlacePercent: 0 },
        { ...tiers, firstPlacePercent: 85.5 },
        { ...tiers, reference: 0 }
      ]) {
        expect((await owner.put(path, bad)).status).toBe(400);
      }

      expect((await judgeApi.put(path, tiers)).status).toBe(403);
      expect((await owner.get(`/api/events/${event.id}/results`)).data.tiers).toEqual({ ...tiers, reference: null });
    } finally {
      results.close();
    }
  });
});
