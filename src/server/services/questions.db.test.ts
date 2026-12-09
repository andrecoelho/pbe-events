// Questions against a real database. Needs a local database (src/server/testing/localDatabase.ts). Each test builds its
// own throwaway event.
import { HttpError } from '@/server/http/route';
import type { LanguageDefinition, QuestionImport } from '@/server/eventFile';
import { getEventFileData, importEventFile } from '@/server/services/eventFile';
import { deleteLanguage } from '@/server/services/languages';
import { addSlide, addSlideNextTo, listSlides, moveToSlide } from '@/server/services/slides';
import {
  addTranslation,
  createQuestion,
  deleteTranslation,
  getQuestion,
  updateQuestion,
  updateTranslation
} from '@/server/services/questions';
import { afterEach, describe, expect, test } from 'bun:test';
import { sql } from 'bun';
import { hasLocalDatabase } from '@/server/testing/localDatabase';

const english = { code: 'en', name: 'English' };
const spanish = { code: 'es', name: 'Spanish' };

function questionsIn(languages: LanguageDefinition[]): QuestionImport[] {
  return [
    {
      type: 'P',
      maxPoints: 2,
      seconds: 30,
      translations: languages.map((language) => ({ lang: language.code, prompt: `Q (${language.code})`, answer: 'A' }))
    }
  ];
}

const events: string[] = [];

// Sets the event's languages and questions, as an event file import that replaces them.
const replaceQuestions = (eventId: string, languages: LanguageDefinition[], questions: QuestionImport[]) =>
  importEventFile(
    eventId,
    '',
    { languages, questions: questions.map((question, i) => ({ ...question, row: i + 1 })) },
    { sections: ['languages', 'questions'], replace: true }
  );

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpError) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected the import to be refused');
}

afterEach(async () => {
  for (const eventId of events.splice(0)) {
    await sql`DELETE FROM events WHERE id = ${eventId}`;
  }
});

describe.skipIf(!hasLocalDatabase)('True/False answers (#9)', () => {
  async function emptyEvent() {
    const eventId = `test-tf-${Bun.randomUUIDv7()}`;
    events.push(eventId);
    await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'TF test')`;
    return eventId;
  }

  test('a new TF question starts as False, and the answer can be changed', async () => {
    const eventId = await emptyEvent();
    const created = (await createQuestion(eventId, { type: 'TF', maxPoints: 1, seconds: 20 }))!;

    expect(created.trueFalseAnswer).toBe(false);

    await updateQuestion((await getQuestion(created.id))!, { trueFalseAnswer: true });
    expect((await getQuestion(created.id))!.true_false_answer).toBe(true);
  });

  test('a question that becomes TF gets False, and only TF questions take an answer', async () => {
    const eventId = await emptyEvent();
    const created = (await createQuestion(eventId, { type: 'P', maxPoints: 1, seconds: 20 }))!;

    expect(created.trueFalseAnswer).toBeNull();
    expect((await rejection(updateQuestion((await getQuestion(created.id))!, { trueFalseAnswer: true }))).status).toBe(
      400
    );

    await updateQuestion((await getQuestion(created.id))!, { type: 'TF' });
    expect((await getQuestion(created.id))!.true_false_answer).toBe(false);
  });

  test('the database refuses a TF question without an answer', async () => {
    const eventId = await emptyEvent();

    await expect(
      sql`INSERT INTO questions (id, number, type, max_points, seconds, event_id)
        VALUES (${Bun.randomUUIDv7()}, 1, 'TF', 1, 20, ${eventId})`
    ).rejects.toThrow('questions_true_false_answer_check');
  });

  test('import stores the answer once and export writes it on the question', async () => {
    const eventId = await emptyEvent();

    await replaceQuestions(
      eventId,
      [english, spanish],
      [
        {
          type: 'TF',
          answer: true,
          maxPoints: 1,
          seconds: 20,
          translations: [
            { lang: 'en', prompt: 'True?', clarification: 'Because' },
            { lang: 'es', prompt: '¿Verdad?' }
          ]
        }
      ]
    );

    const stored: { true_false_answer: boolean; answers: string[] }[] = await sql`
      SELECT q.true_false_answer, array_agg(t.answer) AS answers
      FROM questions q JOIN translations t ON t.question_id = q.id
      WHERE q.event_id = ${eventId} GROUP BY q.id
    `;
    expect(stored[0]!.true_false_answer).toBe(true);
    expect(stored[0]!.answers).toEqual(['', '']);

    const exported = await getEventFileData(eventId, ['questions']);
    expect(exported.questions![0]).toEqual({
      number: 1,
      type: 'TF',
      answer: true,
      maxPoints: 1,
      seconds: 20,
      translations: [
        { lang: 'en', prompt: 'True?', clarification: 'Because' },
        { lang: 'es', prompt: '¿Verdad?' }
      ]
    });
  });
});

describe.skipIf(!hasLocalDatabase)('Fill in the blank points (#63)', () => {
  test('follow the blanks as translations are added, edited and deleted', async () => {
    const eventId = `test-fb-${Bun.randomUUIDv7()}`;
    events.push(eventId);
    await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'FB test')`;
    await replaceQuestions(eventId, [english, spanish], []);
    const languages: { id: string; code: string }[] =
      await sql`SELECT id, code FROM languages WHERE event_id = ${eventId}`;
    const languageId = (code: string) => languages.find((l) => l.code === code)!.id;
    const points = async (id: string) => (await getQuestion(id))!.max_points;

    const created = (await createQuestion(eventId, { type: 'FB', maxPoints: 5, seconds: 20 }))!;
    expect(created.maxPoints).toBe(1);

    const enId = await addTranslation({
      questionId: created.id,
      languageId: languageId('en'),
      prompt: '__, __ and __',
      answer: 'a | b | c'
    });
    expect(await points(created.id)).toBe(3);

    const [en]: {
      id: string;
      prompt: string;
      answer: string;
      clarification: string | null;
      language_id: string;
      question_id: string;
    }[] =
      await sql`SELECT id, prompt, answer, clarification, language_id, question_id FROM translations WHERE id = ${enId}`;
    await updateTranslation({ ...en!, prompt: '__ and __', answer: 'a | b' });
    expect(await points(created.id)).toBe(2);

    const esId = await addTranslation({
      questionId: created.id,
      languageId: languageId('es'),
      prompt: '__, __, __, __',
      answer: ''
    });
    expect(await points(created.id)).toBe(4);

    await deleteTranslation({ id: esId, question_id: created.id });
    expect(await points(created.id)).toBe(2);

    expect((await rejection(updateQuestion((await getQuestion(created.id))!, { maxPoints: 9 }))).status).toBe(400);
  });

  test('a question that becomes FB takes its blanks, and deleting a language recounts', async () => {
    const eventId = `test-fb-${Bun.randomUUIDv7()}`;
    events.push(eventId);
    await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'FB test')`;
    await replaceQuestions(
      eventId,
      [english, spanish],
      [
        {
          type: 'P',
          maxPoints: 7,
          seconds: 20,
          translations: [
            { lang: 'en', prompt: '__ and __', answer: 'a | b' },
            { lang: 'es', prompt: '__, __ y __', answer: 'a | b | c' }
          ]
        }
      ]
    );
    const [question]: { id: string }[] = await sql`SELECT id FROM questions WHERE event_id = ${eventId}`;

    await updateQuestion((await getQuestion(question!.id))!, { type: 'FB' });
    expect((await getQuestion(question!.id))!.max_points).toBe(3);

    const [es]: { id: string }[] = await sql`SELECT id FROM languages WHERE event_id = ${eventId} AND code = 'es'`;
    await deleteLanguage(eventId, es!.id);
    expect((await getQuestion(question!.id))!.max_points).toBe(2);
  });
});

describe.skipIf(!hasLocalDatabase)('Inserting a question in between (#102)', () => {
  // Questions 1–3 (seconds 1, 2, 3 tell them apart) and a slide before question 2.
  async function event() {
    const eventId = `test-insert-${Bun.randomUUIDv7()}`;
    events.push(eventId);
    await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Insert test')`;

    for (const seconds of [1, 2, 3]) {
      await createQuestion(eventId, { type: 'P', maxPoints: 1, seconds });
    }

    await addSlide(eventId, { type: 'slide', content: 'Section', seconds: 0, beforeQuestion: 2 });

    return eventId;
  }

  async function order(eventId: string) {
    const questions: { number: number; seconds: number }[] =
      await sql`SELECT number, seconds FROM questions WHERE event_id = ${eventId} ORDER BY number`;
    const [slide] = await listSlides(eventId);

    return {
      seconds: questions.map((q) => q.seconds),
      numbers: questions.map((q) => q.number),
      slideBefore: slide?.beforeQuestion
    };
  }

  test('above a question: the new one takes its number, after the slides before it', async () => {
    const eventId = await event();
    const created = await createQuestion(eventId, { type: 'P', maxPoints: 1, seconds: 9, insertBefore: 2 });

    expect(created?.number).toBe(2);
    expect(await order(eventId)).toEqual({ seconds: [1, 9, 2, 3], numbers: [1, 2, 3, 4], slideBefore: 2 });
  });

  test('below a question: the new one comes before the next one’s slides', async () => {
    const eventId = await event();
    const created = await createQuestion(eventId, { type: 'P', maxPoints: 1, seconds: 9, insertAfter: 1 });

    expect(created?.number).toBe(2);
    expect(await order(eventId)).toEqual({ seconds: [1, 9, 2, 3], numbers: [1, 2, 3, 4], slideBefore: 3 });
  });

  test('below the last question', async () => {
    const eventId = await event();

    expect((await createQuestion(eventId, { type: 'P', maxPoints: 1, seconds: 9, insertAfter: 3 }))?.number).toBe(4);
    expect((await order(eventId)).seconds).toEqual([1, 2, 3, 9]);
  });

  test('a slide below a question goes ahead of the next question’s slides', async () => {
    const eventId = await event();
    const below = await addSlide(eventId, { type: 'pause', content: '', seconds: 0, beforeQuestion: 2, first: true });
    const above = await addSlide(eventId, { type: 'pause', content: '', seconds: 0, beforeQuestion: 2 });

    expect(
      (await listSlides(eventId)).map((slide) => [
        slide.id === below ? 'below' : slide.id === above ? 'above' : 'old',
        slide.number,
        slide.beforeQuestion
      ])
    ).toEqual([
      ['below', 1, 2],
      ['old', 2, 2],
      ['above', 3, 2]
    ]);
  });

  test('next to a question that doesn’t exist: nothing changes', async () => {
    const eventId = await event();

    expect(await createQuestion(eventId, { type: 'P', maxPoints: 1, seconds: 9, insertBefore: 4 })).toBeNull();
    expect(await createQuestion(eventId, { type: 'P', maxPoints: 1, seconds: 9, insertAfter: 4 })).toBeNull();
    expect(await order(eventId)).toEqual({ seconds: [1, 2, 3], numbers: [1, 2, 3], slideBefore: 2 });
  });
});

describe.skipIf(!hasLocalDatabase)('Inserting next to a slide (#102)', () => {
  // Questions 1–3 (named by their seconds), slides A and B before question 2, slide E at the end.
  async function event() {
    const eventId = `test-insert-slide-${Bun.randomUUIDv7()}`;
    events.push(eventId);
    await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Insert test')`;

    for (const seconds of [1, 2, 3]) {
      await createQuestion(eventId, { type: 'P', maxPoints: 1, seconds });
    }

    const ids: Record<string, string> = {};

    for (const [content, beforeQuestion] of [
      ['A', 2],
      ['B', 2],
      ['E', null]
    ] as const) {
      ids[content] = await addSlide(eventId, { type: 'slide', content, seconds: 0, beforeQuestion });
    }

    return { eventId, ids };
  }

  // Everything in order, as the run shows it: Q<seconds> for questions, the content for slides.
  async function sequence(eventId: string) {
    const questions: { number: number; seconds: number }[] =
      await sql`SELECT number, seconds FROM questions WHERE event_id = ${eventId} ORDER BY number`;
    const slides = await listSlides(eventId);
    const before = (number: number | null) =>
      slides.filter((slide) => slide.beforeQuestion === number).map((slide) => slide.content);

    return [...questions.flatMap((q) => [...before(q.number), `Q${q.seconds}`]), ...before(null)];
  }

  const newQuestion = (eventId: string, slideId: string, where: 'above' | 'below') =>
    createQuestion(eventId, { type: 'P', maxPoints: 1, seconds: 9, nextToSlide: { slideId, where } });
  const newSlide = (eventId: string, slideId: string, where: 'above' | 'below') =>
    addSlideNextTo(eventId, { type: 'slide', content: 'N', seconds: 0 }, { slideId, where });

  test('a question above or below a slide', async () => {
    const above = await event();
    expect((await newQuestion(above.eventId, above.ids.B!, 'above'))?.number).toBe(2);
    expect(await sequence(above.eventId)).toEqual(['Q1', 'A', 'Q9', 'B', 'Q2', 'Q3', 'E']);

    const below = await event();
    expect((await newQuestion(below.eventId, below.ids.A!, 'below'))?.number).toBe(2);
    expect(await sequence(below.eventId)).toEqual(['Q1', 'A', 'Q9', 'B', 'Q2', 'Q3', 'E']);
  });

  test('a question next to a slide at the end', async () => {
    const above = await event();
    expect((await newQuestion(above.eventId, above.ids.E!, 'above'))?.number).toBe(4);
    expect(await sequence(above.eventId)).toEqual(['Q1', 'A', 'B', 'Q2', 'Q3', 'Q9', 'E']);

    const below = await event();
    await newQuestion(below.eventId, below.ids.E!, 'below');
    expect(await sequence(below.eventId)).toEqual(['Q1', 'A', 'B', 'Q2', 'Q3', 'E', 'Q9']);
  });

  test('a slide above or below a slide', async () => {
    const above = await event();
    await newSlide(above.eventId, above.ids.B!, 'above');
    expect(await sequence(above.eventId)).toEqual(['Q1', 'A', 'N', 'B', 'Q2', 'Q3', 'E']);

    const below = await event();
    await newSlide(below.eventId, below.ids.B!, 'below');
    expect(await sequence(below.eventId)).toEqual(['Q1', 'A', 'B', 'N', 'Q2', 'Q3', 'E']);
    expect((await listSlides(below.eventId)).map((slide) => slide.number)).toEqual([1, 2, 3, 4]);
  });

  test('next to a slide of another event: nothing changes', async () => {
    const { eventId } = await event();
    const other = await event();

    expect(await newQuestion(eventId, other.ids.A!, 'above')).toBeNull();
    expect(await newSlide(eventId, other.ids.A!, 'below')).toBeNull();
    expect(await sequence(eventId)).toEqual(['Q1', 'A', 'B', 'Q2', 'Q3', 'E']);
  });

  // Typing "s3" in a # (moveToSlide): the item ends up where that slide was.
  const slideTo = (eventId: string, slideId: string, targetId: string) =>
    moveToSlide(eventId, { kind: 'slide', id: slideId }, targetId);

  test('a slide into another slide’s place, up or down, before the same question', async () => {
    const up = await event();
    expect(await slideTo(up.eventId, up.ids.B!, up.ids.A!)).toBe(true);
    expect(await sequence(up.eventId)).toEqual(['Q1', 'B', 'A', 'Q2', 'Q3', 'E']);

    const down = await event();
    expect(await slideTo(down.eventId, down.ids.A!, down.ids.B!)).toBe(true);
    expect(await sequence(down.eventId)).toEqual(['Q1', 'B', 'A', 'Q2', 'Q3', 'E']);
    expect((await listSlides(down.eventId)).map((slide) => slide.number)).toEqual([1, 2, 3]);
  });

  test('a slide into the place of a slide before another question, or at the end', async () => {
    const up = await event();
    await slideTo(up.eventId, up.ids.E!, up.ids.A!);
    expect(await sequence(up.eventId)).toEqual(['Q1', 'E', 'A', 'B', 'Q2', 'Q3']);

    const down = await event();
    await slideTo(down.eventId, down.ids.A!, down.ids.E!);
    expect(await sequence(down.eventId)).toEqual(['Q1', 'B', 'Q2', 'Q3', 'E', 'A']);
  });

  test('a question into a slide’s place: renumbered, its neighbours’ slides staying put', async () => {
    const up = await event();
    expect(await moveToSlide(up.eventId, { kind: 'question', id: await questionId(up.eventId, 3) }, up.ids.A!)).toBe(
      true
    );
    expect(await sequence(up.eventId)).toEqual(['Q1', 'Q3', 'A', 'B', 'Q2', 'E']);

    const down = await event();
    await moveToSlide(down.eventId, { kind: 'question', id: await questionId(down.eventId, 1) }, down.ids.B!);
    expect(await sequence(down.eventId)).toEqual(['A', 'B', 'Q1', 'Q2', 'Q3', 'E']);
  });

  test('into the place of another event’s slide: nothing changes', async () => {
    const { eventId, ids } = await event();
    const other = await event();

    expect(await slideTo(eventId, ids.A!, other.ids.A!)).toBe(false);
    expect(await sequence(eventId)).toEqual(['Q1', 'A', 'B', 'Q2', 'Q3', 'E']);
  });

  async function questionId(eventId: string, number: number) {
    const [row]: { id: string }[] =
      await sql`SELECT id FROM questions WHERE event_id = ${eventId} AND number = ${number}`;

    return row!.id;
  }
});

describe.skipIf(!hasLocalDatabase)('getEventFileData', () => {
  test('lists languages and translations in language code order, whatever order they were added in', async () => {
    const eventId = `test-export-${Bun.randomUUIDv7()}`;
    events.push(eventId);

    await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Export test')`;
    await replaceQuestions(eventId, [spanish, english], questionsIn([spanish, english]));

    const exported = await getEventFileData(eventId, ['languages', 'questions']);

    expect(exported.languages!.map((language) => language.code)).toEqual(['en', 'es']);
    expect(exported.questions![0]!.translations.map((translation) => translation.lang)).toEqual(['en', 'es']);
  });
});
