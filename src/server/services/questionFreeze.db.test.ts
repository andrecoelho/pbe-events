// The question freeze (#95) and the live item built from the database, against a real database.
// Runs only when POSTGRES_URL is a local dev database (`mise run db`); CI has none, so it skips there.
import { buildActiveItem, rebuildActiveItem } from '@/server/services/activeItem';
import { setAnswerPoints } from '@/server/services/answers';
import { answerState, answerStates, structureLock } from '@/server/services/questionFreeze';
import { getQuestion, setQuestionGraded, updateQuestion } from '@/server/services/questions';
import { setRunStatus } from '@/server/services/runs';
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

afterEach(async () => {
  for (const eventId of events.splice(0)) {
    await sql`DELETE FROM events WHERE id = ${eventId}`;
  }
});

// An event with a run, a slide, one team, a TF question (answer false) and a Points question nobody answered.
async function makeEvent() {
  const eventId = `test-freeze-${Bun.randomUUIDv7()}`;
  const id = (name: string) => `${eventId}-${name}`;
  events.push(eventId);

  await sql`INSERT INTO events (id, name, title_remarks) VALUES (${eventId}, 'Freeze test', 'Remarks')`;
  await sql`INSERT INTO runs (event_id, status, grace_period) VALUES (${eventId}, 'not_started', 2)`;
  await sql`INSERT INTO slides (id, event_id, number, content) VALUES (${id('s')}, ${eventId}, 1, 'Welcome')`;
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

  return { eventId, tf: id('tf'), p: id('p'), answerId: id('a'), answer };
}

describe.skipIf(!isLocalDatabase())('question freeze', () => {
  test('a question is answered once any team has an answer row', async () => {
    const { eventId, tf, p, answer } = await makeEvent();

    expect(await answerState(tf)).toEqual({ answered: false, graded: false });

    await answer();

    expect(await answerStates(eventId)).toEqual({
      [tf]: { answered: true, graded: false },
      [p]: { answered: false, graded: false }
    });
  });

  test('graded means marked graded or any judge’s points, not automatic points', async () => {
    const { eventId, tf, answerId, answer } = await makeEvent();
    await answer();

    expect((await answerState(tf)).graded).toBe(false);

    await setAnswerPoints(eventId, answerId, 2);
    expect((await answerState(tf)).graded).toBe(true);

    await setAnswerPoints(eventId, answerId, null);
    await setQuestionGraded(eventId, tf, true);
    expect((await answerState(tf)).graded).toBe(true);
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

describe.skipIf(!isLocalDatabase())('live items from the database', () => {
  test('builds the title, a slide and each step of a question', async () => {
    const { eventId, tf, answer } = await makeEvent();
    await answer();

    expect(await buildActiveItem(eventId, { type: 'title' })).toEqual({
      type: 'title',
      title: 'PATHFINDER BIBLE EXPERIENCE',
      remarks: 'Remarks'
    });
    expect(await buildActiveItem(eventId, { type: 'slide', number: 1 })).toEqual({
      type: 'slide',
      number: 1,
      content: 'Welcome'
    });
    expect(await buildActiveItem(eventId, { type: 'slide', number: 9 })).toBeNull();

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
