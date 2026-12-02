// The question freeze (#95) and the live item built from the database, against a real database. Needs a local database
// (src/server/testing/localDatabase.ts).
import { buildActiveItem, rebuildActiveItem } from '@/server/services/activeItem';
import { markAnswersGraded, setAnswerPoints } from '@/server/services/answers';
import { answerState, answerStates, structureLock } from '@/server/services/questionFreeze';
import { getQuestion, updateQuestion } from '@/server/services/questions';
import { setRunStatus } from '@/server/services/runs';
import { afterEach, describe, expect, test } from 'bun:test';
import { sql } from 'bun';
import { hasLocalDatabase } from '@/server/testing/localDatabase';

const events: string[] = [];

afterEach(async () => {
  for (const eventId of events.splice(0)) {
    await sql`DELETE FROM events WHERE id = ${eventId}`;
    await sql`DELETE FROM users WHERE id = ${`${eventId}-judge`}`;
  }
});

// An event with a run, a slide, one team, a TF question (answer false) and a Points question nobody answered.
async function makeEvent() {
  const eventId = `test-freeze-${Bun.randomUUIDv7()}`;
  const id = (name: string) => `${eventId}-${name}`;
  events.push(eventId);

  await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Freeze test')`;
  await sql`
    INSERT INTO users (id, email, password, first_name, last_name)
    VALUES (${id('judge')}, ${`${id('judge')}@example.com`}, 'x', 'Maria', 'Silva')
  `;
  await sql`INSERT INTO runs (event_id, status) VALUES (${eventId}, 'not_started')`;
  await sql`INSERT INTO slides (id, event_id, number, content) VALUES (${id('s')}, ${eventId}, 1, 'Welcome')`;
  await sql`
    INSERT INTO slides (id, event_id, number, type, content, seconds) VALUES (${id('pause')}, ${eventId}, 2, 'pause', 'Break', 90)
  `;
  await sql`INSERT INTO languages (id, code, name, event_id) VALUES (${id('en')}, 'en', 'English', ${eventId})`;
  await sql`INSERT INTO teams (id, number, name, event_id, language_id) VALUES (${id('t')}, 1, 'T', ${eventId}, ${id('en')})`;
  await sql`
    INSERT INTO questions (id, number, type, max_points, seconds, true_false_answer, event_id)
    VALUES (${id('tf')}, 1, 'TF', 2, 20, false, ${eventId}), (${id('p')}, 2, 'P', 4, 30, null, ${eventId})
  `;
  await sql`
    INSERT INTO translations (id, prompt, answer, language_id, question_id)
    VALUES (${id('tf-en')}, 'True?', '', ${id('en')}, ${id('tf')}), (${id('p-en')}, 'Who?', 'Daniel', ${id('en')}, ${id('p')})
  `;

  const answer = async () => {
    await sql`
      INSERT INTO answers (id, answer, question_id, team_id, translation_id, auto_points_awarded)
      VALUES (${id('a')}, 'true', ${id('tf')}, ${id('t')}, ${id('tf-en')}, 0)
    `;
  };

  return { eventId, tf: id('tf'), p: id('p'), answerId: id('a'), answer, judge: id('judge') };
}

describe.skipIf(!hasLocalDatabase)('question freeze', () => {
  test('a question is answered once any team has an answer row', async () => {
    const { eventId, tf, p, answer } = await makeEvent();

    expect(await answerState(tf)).toEqual({ answered: false, graded: false });

    await answer();

    const notGraded = { graded: false, fullyGraded: false, graders: [], lastGradedAt: null };
    expect(await answerStates(eventId)).toEqual({
      [tf]: { answered: true, answerCount: 1, ...notGraded },
      [p]: { answered: false, answerCount: 0, ...notGraded }
    });
  });

  test('graded means a person graded any answer (#106), not automatic points', async () => {
    const { eventId, tf, answerId, answer, judge } = await makeEvent();
    await answer();

    expect((await answerState(tf)).graded).toBe(false);

    await setAnswerPoints(eventId, answerId, 2, judge);
    expect((await answerState(tf)).graded).toBe(true);

    await setAnswerPoints(eventId, answerId, null, judge);
    expect((await answerState(tf)).graded).toBe(false);

    await markAnswersGraded(eventId, tf, [answerId], judge);
    expect((await answerState(tf)).graded).toBe(true);
    expect((await answerStates(eventId))[tf]).toEqual({
      answered: true,
      graded: true,
      answerCount: 1,
      fullyGraded: true,
      graders: ['Maria Silva'],
      lastGradedAt: expect.any(Date)
    });
  });

  test('the list is frozen while the run is in progress or paused, or once there are answers', async () => {
    const { eventId, answer } = await makeEvent();

    expect(await structureLock(eventId)).toEqual({ runInProgress: false, answerCount: 0 });

    await setRunStatus(eventId, 'paused');
    expect((await structureLock(eventId)).runInProgress).toBe(true);

    await setRunStatus(eventId, 'completed');
    await answer();
    expect(await structureLock(eventId)).toEqual({ runInProgress: false, answerCount: 1 });
  });

  test('a corrected key regrades the saved answers', async () => {
    const { tf, answerId, answer } = await makeEvent();
    await answer();

    await updateQuestion((await getQuestion(tf))!, { trueFalseAnswer: true });

    const [row]: { auto_points_awarded: number }[] = await sql`
      SELECT auto_points_awarded FROM answers WHERE id = ${answerId}
    `;
    expect(row!.auto_points_awarded).toBe(2);
  });
});

describe.skipIf(!hasLocalDatabase)('live items from the database', () => {
  test('builds a slide, a pause slide and each step of a question', async () => {
    const { eventId, tf, answer } = await makeEvent();
    await answer();

    expect(await buildActiveItem(eventId, { type: 'slide', id: `${eventId}-s` })).toEqual({
      type: 'slide',
      id: `${eventId}-s`,
      number: 1,
      content: 'Welcome'
    });
    // A pause slide's countdown starts when it's shown (#25).
    expect(await buildActiveItem(eventId, { type: 'slide', id: `${eventId}-pause` })).toEqual({
      type: 'pause',
      id: `${eventId}-pause`,
      number: 2,
      content: 'Break',
      seconds: 90,
      endsAt: null
    });
    expect(await buildActiveItem(eventId, { type: 'slide', id: 'nope' })).toBeNull();

    const reading = await buildActiveItem(eventId, { type: 'question', id: tf, phase: 'reading' });
    expect(reading).toMatchObject({ phase: 'reading', number: 1, questionType: 'TF', seconds: 20 });

    const shown = await buildActiveItem(eventId, { type: 'question', id: tf, phase: 'answer' });
    expect(shown).toMatchObject({ phase: 'answer', translations: [{ languageCode: 'en', answer: 'false' }] });
    expect(shown?.type === 'question' && shown.phase === 'answer' && Object.values(shown.answers)[0]).toMatchObject({
      answerText: 'true',
      autoPoints: 0
    });
  });

  test('a question from another event is not built', async () => {
    const first = await makeEvent();
    const second = await makeEvent();

    expect(await buildActiveItem(second.eventId, { type: 'question', id: first.tf, phase: 'prompt' })).toBeNull();
  });

  test('rebuilding shows the saved question and keeps the open question’s timer', async () => {
    const { eventId, p } = await makeEvent();
    const open = await buildActiveItem(eventId, { type: 'question', id: p, phase: 'prompt' });

    if (open?.type !== 'question' || open.phase !== 'prompt') {
      throw new Error('expected an open question');
    }

    open.endsAt = 123;
    await sql`UPDATE translations SET prompt = 'Who was thrown to the lions?' WHERE question_id = ${p}`;

    expect(await rebuildActiveItem(eventId, open)).toMatchObject({
      endsAt: 123,
      pausedMs: null,
      isTimeUp: false,
      translations: [{ prompt: 'Who was thrown to the lions?' }]
    });
  });
});
