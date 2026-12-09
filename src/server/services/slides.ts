// Slides among the questions (#25). A slide sits right before a question (`before_question_id`), or after the last
// question when that's null; slides are numbered in that order, apart from the questions. Callers check permissions
// and the question freeze (adding, deleting and moving slides follow the questions' rule).
import type { RunSlide, SlideType } from '@/types';
import { sql } from 'bun';

type Tx = Bun.TransactionSQL | typeof sql;

export interface SlideRow {
  id: string;
  event_id: string;
  number: number;
  type: SlideType;
  content: string;
  seconds: number;
  before_question_id: string | null;
}

// Every slide in order, with the number of the question it comes before.
export async function listSlides(eventId: string, tx: Tx = sql): Promise<RunSlide[]> {
  const rows: (Omit<RunSlide, 'beforeQuestion' | 'beforeQuestionId'> & {
    before_question: number | null;
    before_question_id: string | null;
  })[] = await tx`
    SELECT s.id, s.number, s.type, s.content, s.seconds, q.number AS before_question, s.before_question_id
    FROM slides s
    LEFT JOIN questions q ON q.id = s.before_question_id
    WHERE s.event_id = ${eventId}
    ORDER BY s.number
  `;

  return rows.map(({ before_question, before_question_id, ...slide }) => ({
    ...slide,
    beforeQuestion: before_question,
    beforeQuestionId: before_question_id
  }));
}

export async function getSlide(slideId: string, tx: Tx = sql): Promise<SlideRow | null> {
  const rows: SlideRow[] = await tx`
    SELECT id, event_id, number, type, content, seconds, before_question_id FROM slides WHERE id = ${slideId}
  `;

  return rows[0] ?? null;
}

export async function getSlideByEvent(eventId: string, slideId: string): Promise<RunSlide | null> {
  const slides = await listSlides(eventId);

  return slides.find((slide) => slide.id === slideId) ?? null;
}

// Numbers the event's slides 1, 2, … in their order: by the question each comes before (the ones after the last
// question at the end), then by their current number. Through negative numbers, since numbers are unique per event.
export async function renumberSlides(tx: Tx, eventId: string) {
  await tx`
    UPDATE slides s SET number = -r.n
    FROM (
      SELECT s2.id, row_number() OVER (ORDER BY q.number NULLS LAST, s2.number) AS n
      FROM slides s2
      LEFT JOIN questions q ON q.id = s2.before_question_id
      WHERE s2.event_id = ${eventId}
    ) r
    WHERE s.id = r.id
  `;
  await tx`UPDATE slides SET number = -number WHERE event_id = ${eventId} AND number < 0`;
}

// The id of the event's question with this number, or null (the end) when there's none.
async function questionIdByNumber(tx: Tx, eventId: string, number: number | null) {
  if (number === null) {
    return null;
  }

  const rows: { id: string }[] = await tx`
    SELECT id FROM questions WHERE event_id = ${eventId} AND number = ${number}
  `;

  return rows[0]?.id ?? null;
}

// Adds a slide right before question `beforeQuestion` (after any slides already there), or at the end when it's null
// or past the last question. Returns its id.
export async function addSlide(
  eventId: string,
  // `first`: ahead of the slides already before that question (#102: inserted right below the question before),
  // rather than after them.
  slide: { type: SlideType; content: string; seconds: number; beforeQuestion: number | null; first?: boolean },
  tx?: Bun.TransactionSQL
): Promise<string> {
  const id = Bun.randomUUIDv7();

  const insert = async (t: Bun.TransactionSQL) => {
    const beforeQuestionId = await questionIdByNumber(t, eventId, slide.beforeQuestion);

    await t`
      INSERT INTO slides (id, event_id, number, type, content, seconds, before_question_id)
      VALUES (${id}, ${eventId},
        (SELECT CASE WHEN ${slide.first ?? false} THEN COALESCE(MIN(number), 1) - 1 ELSE COALESCE(MAX(number), 0) + 1 END
          FROM slides WHERE event_id = ${eventId}),
        ${slide.type}, ${slide.content}, ${slide.type === 'pause' ? slide.seconds : 0}, ${beforeQuestionId})
    `;
    await renumberSlides(t, eventId);
  };

  if (tx) {
    await insert(tx);
  } else {
    await sql.begin(insert);
  }

  return id;
}

// Adds a slide right above or below another (#102): in its place among the slides before the same question, the
// later slides moving down one. Null when that slide isn't the event's.
export async function addSlideNextTo(
  eventId: string,
  slide: { type: SlideType; content: string; seconds: number },
  nextTo: { slideId: string; where: 'above' | 'below' }
): Promise<string | null> {
  const id = Bun.randomUUIDv7();

  return await sql.begin(async (tx) => {
    const rows: { number: number; before_question_id: string | null }[] = await tx`
      SELECT number, before_question_id FROM slides WHERE id = ${nextTo.slideId} AND event_id = ${eventId}
    `;
    const neighbour = rows[0];

    if (!neighbour) {
      return null;
    }

    const at = nextTo.where === 'above' ? neighbour.number : neighbour.number + 1;

    // Slide numbers are unique per event, so the later ones go through negative numbers first.
    await tx`UPDATE slides SET number = -(number + 1) WHERE event_id = ${eventId} AND number >= ${at}`;
    await tx`UPDATE slides SET number = -number WHERE event_id = ${eventId} AND number < 0`;
    await tx`
      INSERT INTO slides (id, event_id, number, type, content, seconds, before_question_id)
      VALUES (${id}, ${eventId}, ${at}, ${slide.type}, ${slide.content}, ${slide.type === 'pause' ? slide.seconds : 0},
        ${neighbour.before_question_id})
    `;

    return id;
  });
}

// Changes the given fields. `beforeQuestion` moves the slide right before that question (after any slides already
// there), or to the end when it's null or past the last question.
export async function updateSlide(
  slide: SlideRow,
  changes: { type?: SlideType; content?: string; seconds?: number; beforeQuestion?: number | null }
) {
  const type = changes.type ?? slide.type;
  const seconds = type === 'pause' ? (changes.seconds ?? slide.seconds) : 0;

  await sql.begin(async (tx) => {
    await tx`
      UPDATE slides SET type = ${type}, content = ${changes.content ?? slide.content}, seconds = ${seconds}
      WHERE id = ${slide.id}
    `;

    if (changes.beforeQuestion !== undefined) {
      const beforeQuestionId = await questionIdByNumber(tx, slide.event_id, changes.beforeQuestion);

      // Last among the slides already there.
      await tx`
        UPDATE slides SET before_question_id = ${beforeQuestionId},
          number = (SELECT MAX(number) + 1 FROM slides WHERE event_id = ${slide.event_id})
        WHERE id = ${slide.id}
      `;
      await renumberSlides(tx, slide.event_id);
    }
  });
}

// Moves a question or a slide into the place of another slide (typing "s3" in its #): it ends up where that slide
// was, and that slide moves over one toward where the item came from (after it when the item came from above,
// before it when from below), as typing a question number does for questions. Only the item moves: a question's
// own slides stay where they were. Questions are renumbered in the new order, and each slide comes before the next
// question after it. False when either isn't the event's.
export async function moveToSlide(
  eventId: string,
  item: { kind: 'question' | 'slide'; id: string },
  targetSlideId: string
): Promise<boolean> {
  return await sql.begin(async (tx) => {
    const questions: { id: string; number: number }[] = await tx`
      SELECT id, number FROM questions WHERE event_id = ${eventId} ORDER BY number
    `;
    const slides: { id: string; number: number; before_question_id: string | null }[] = await tx`
      SELECT id, number, before_question_id FROM slides WHERE event_id = ${eventId} ORDER BY number
    `;

    // The table's rows in order: each question's slides, then it; the slides after the last question at the end.
    type Row = { kind: 'question' | 'slide'; id: string };
    const order: Row[] = [];

    for (const question of questions) {
      for (const slide of slides.filter((s) => s.before_question_id === question.id)) {
        order.push({ kind: 'slide', id: slide.id });
      }

      order.push({ kind: 'question', id: question.id });
    }

    for (const slide of slides.filter((s) => s.before_question_id === null)) {
      order.push({ kind: 'slide', id: slide.id });
    }

    const from = order.findIndex((row) => row.kind === item.kind && row.id === item.id);
    const to = order.findIndex((row) => row.kind === 'slide' && row.id === targetSlideId);

    if (from === -1 || to === -1) {
      return false;
    }

    if (from === to) {
      return true;
    }

    const [moved] = order.splice(from, 1);
    order.splice(to, 0, moved!);

    // Numbers, anchors and slide numbers in the new order, written through negative numbers (unique per event).
    let questionNumber = 0;
    let slideNumber = 0;
    const pending: string[] = [];
    const anchors = new Map<string, string | null>();
    const slideNumbers = new Map<string, number>();
    const questionNumbers = new Map<string, number>();

    for (const row of order) {
      if (row.kind === 'slide') {
        slideNumbers.set(row.id, ++slideNumber);
        pending.push(row.id);
      } else {
        questionNumbers.set(row.id, ++questionNumber);

        for (const id of pending.splice(0)) {
          anchors.set(id, row.id);
        }
      }
    }

    for (const id of pending) {
      anchors.set(id, null);
    }

    for (const question of questions) {
      const number = questionNumbers.get(question.id)!;

      if (number !== question.number) {
        await tx`UPDATE questions SET number = ${-number} WHERE id = ${question.id}`;
      }
    }

    await tx`UPDATE questions SET number = -number WHERE event_id = ${eventId} AND number < 0`;

    for (const slide of slides) {
      const number = slideNumbers.get(slide.id)!;
      const anchor = anchors.get(slide.id) ?? null;

      if (number !== slide.number || anchor !== slide.before_question_id) {
        await tx`UPDATE slides SET number = ${-number}, before_question_id = ${anchor} WHERE id = ${slide.id}`;
      }
    }

    await tx`UPDATE slides SET number = -number WHERE event_id = ${eventId} AND number < 0`;

    return true;
  });
}

export async function deleteSlide(slide: Pick<SlideRow, 'id' | 'event_id'>) {
  await sql.begin(async (tx) => {
    await tx`DELETE FROM slides WHERE id = ${slide.id}`;
    await renumberSlides(tx, slide.event_id);
  });
}

// Before a question is deleted: its slides move to the question after it (or the end).
export async function reanchorSlides(tx: Tx, eventId: string, question: { id: string; number: number }) {
  await tx`
    UPDATE slides SET before_question_id = (
      SELECT id FROM questions WHERE event_id = ${eventId} AND number > ${question.number} ORDER BY number LIMIT 1
    )
    WHERE before_question_id = ${question.id}
  `;
}
