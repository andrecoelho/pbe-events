// Automatic grading (#64) against a real database: answers are graded as they're saved and again when the answer
// key changes, and judges' points are never touched. Runs only when POSTGRES_URL is a local dev database
// (`mise run db`); CI has none, so it skips there.
import { saveAnswer } from '@/server/services/answers';
import { getQuestion, getTranslation, updateQuestion, updateTranslation } from '@/server/services/questions';
import { autoGrade } from '@/autoGrade';
import { importEventFile } from '@/server/services/eventFile';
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

// An event with a TF question (answer true) and an FB question, one English team, and that team's answers saved
// the way the live run saves them.
async function makeEvent() {
  const eventId = `test-autograde-${Bun.randomUUIDv7()}`;
  events.push(eventId);
  await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Auto grade test')`;
  await importEventFile(
    eventId,
    '',
    {
      languages: [{ code: 'en', name: 'English' }],
      questions: [
        {
          type: 'TF',
          answer: true,
          maxPoints: 2,
          seconds: 20,
          translations: [{ lang: 'en', prompt: 'True?' }],
          row: 1
        },
        {
          type: 'FB',
          maxPoints: 3,
          seconds: 30,
          translations: [{ lang: 'en', prompt: '__, __ and __', answer: 'Shadrach | Meshach | Abednego' }],
          row: 2
        }
      ]
    },
    { sections: ['languages', 'questions'], replace: true }
  );

  const [language]: { id: string }[] = await sql`SELECT id FROM languages WHERE event_id = ${eventId}`;
  const teamId = `${eventId}-team`;
  await sql`INSERT INTO teams (id, number, name, event_id, language_id) VALUES (${teamId}, 1, 'T', ${eventId}, ${language!.id})`;
  const questions: { id: string; type: string; max_points: number }[] = await sql`
    SELECT id, type, max_points FROM questions WHERE event_id = ${eventId} ORDER BY number
  `;

  // As handleSUBMIT_ANSWER does.
  const submit = async (questionId: string, text: string) => {
    const question = questions.find((q) => q.id === questionId)!;
    const translation = (await getTranslation(questionId, language!.id))!;
    const { points: autoPoints } = autoGrade(
      question.type as 'TF' | 'FB',
      translation.answer_key,
      text,
      question.max_points
    );

    return await saveAnswer({ questionId, teamId, translationId: translation.id, text, autoPoints });
  };

  return { tf: questions[0]!.id, fb: questions[1]!.id, submit };
}

async function points(answerId: string) {
  const [row]: { points_awarded: number | null; auto_points_awarded: number | null }[] = await sql`
    SELECT points_awarded, auto_points_awarded FROM answers WHERE id = ${answerId}
  `;

  return { judge: row!.points_awarded, auto: row!.auto_points_awarded };
}

describe.skipIf(!isLocalDatabase())('automatic grading', () => {
  test('grades True/False and Fill in the blank answers as they are saved', async () => {
    const { tf, fb, submit } = await makeEvent();

    expect(await points(await submit(tf, 'true'))).toEqual({ judge: null, auto: 2 });
    expect(await points(await submit(fb, 'shadrach | Mesach | Abed-nego'))).toEqual({ judge: null, auto: 2 });
  });

  test('regrades when the answer key is corrected, leaving judges’ points alone', async () => {
    const { tf, fb, submit } = await makeEvent();
    const tfAnswer = await submit(tf, 'false');
    const fbAnswer = await submit(fb, 'Shadrach | Mesach | Abednego');
    await sql`UPDATE answers SET points_awarded = 1 WHERE id = ${tfAnswer}`;

    await updateQuestion((await getQuestion(tf))!, { trueFalseAnswer: false });
    expect(await points(tfAnswer)).toEqual({ judge: 1, auto: 2 });

    // The key had a typo the team didn't make.
    const [translation]: {
      id: string;
      prompt: string;
      answer: string;
      clarification: string | null;
      language_id: string;
      question_id: string;
    }[] =
      await sql`SELECT id, prompt, answer, clarification, language_id, question_id FROM translations WHERE question_id = ${fb}`;
    await updateTranslation({ ...translation!, answer: 'Shadrach | Mesach | Abednego' });
    expect(await points(fbAnswer)).toEqual({ judge: null, auto: 3 });
  });

  test('a new answer replaces the old grade, and Points questions get none', async () => {
    const { tf, submit } = await makeEvent();
    const answer = await submit(tf, 'true');
    await sql`UPDATE answers SET points_awarded = 0 WHERE id = ${answer}`;

    await submit(tf, 'false');
    expect(await points(answer)).toEqual({ judge: null, auto: 0 });

    await updateQuestion((await getQuestion(tf))!, { type: 'P' });
    expect(await points(answer)).toEqual({ judge: null, auto: null });
  });
});
