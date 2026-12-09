import { describe, expect, test } from 'bun:test';
import {
  isSlideReference,
  copyAllRows,
  copyRows,
  encodeTsv,
  isBlock,
  parseTsv,
  parseType,
  parseDuration,
  planPaste,
  type GridItem,
  type GridQuestion,
  type GridSlide
} from './questionsGrid';

const languages = ['en', 'es'];

const question = (number: number, type: GridQuestion['type'] = 'P'): GridQuestion => ({
  number,
  type,
  maxPoints: type === 'FB' ? 2 : 1,
  seconds: 30,
  trueFalseAnswer: type === 'TF' ? true : null,
  translations: {
    en: { prompt: `Q${number} en`, answer: `A${number} en`, clarification: type === 'TF' ? `C${number} en` : null },
    es: { prompt: `Q${number} es`, answer: `A${number} es`, clarification: null }
  }
});

const questions = [question(1), question(2, 'TF'), question(3)];

describe('TSV', () => {
  test('round-trips tabs, line breaks and quotes', () => {
    const rows = [
      ['a', 'tab\there'],
      ['line\nbreak', 'say "hi"'],
      ['', 'end']
    ];

    expect(parseTsv(encodeTsv(rows))).toEqual(rows);
  });

  test('reads Windows line breaks and ignores the trailing one', () => {
    expect(parseTsv('a\tb\r\nc\td\r\n')).toEqual([
      ['a', 'b'],
      ['c', 'd']
    ]);
  });

  test('one value is not a block', () => {
    expect(isBlock('Joshua\n')).toBe(false);
    expect(isBlock('a\tb')).toBe(true);
    expect(isBlock('a\nb')).toBe(true);
  });
});

describe('parseType', () => {
  test('accepts codes, labels and the old PG/PS', () => {
    expect(['P', 'points', 'PG', 'ps'].map(parseType)).toEqual(['P', 'P', 'P', 'P']);
    expect(['TF', 'True/False', 'true false'].map(parseType)).toEqual(['TF', 'TF', 'TF']);
    expect(['FB', 'Fill in the blank'].map(parseType)).toEqual(['FB', 'FB']);
    expect(parseType('essay')).toBeNull();
  });
});

describe('copyRows', () => {
  test('repeats the question fields on each language row', () => {
    expect(copyRows(questions, languages, { r0: 1, r1: 2, c0: 0, c1: 7 })).toEqual([
      ['1', 'Points', '1', '30', '', 'ES', 'Q1 es', 'A1 es'],
      ['2', 'True/False', '1', '30', 'True', 'EN', 'Q2 en', 'C2 en']
    ]);
  });

  test('a selection of only question columns is one row per question', () => {
    expect(copyRows(questions, languages, { r0: 0, r1: 5, c0: 3, c1: 3 })).toEqual([['30'], ['30'], ['30']]);
  });

  test('copy all starts with a header row', () => {
    const rows = copyAllRows(questions, languages);

    expect(rows[0]).toEqual(['#', 'Type', 'Points', 'Seconds', 'True/False', 'Language', 'Prompt', 'Answer']);
    expect(rows).toHaveLength(1 + 6);
  });
});

describe('planPaste', () => {
  test('a column of prompts walks down the language rows and adds questions past the end', () => {
    const plan = planPaste('p1\np2\np3\np4', { row: 4, column: 6 }, questions, languages);

    expect(plan.questions).toEqual([
      { index: 2, changes: {}, translations: { en: { prompt: 'p1' }, es: { prompt: 'p2' } } },
      { index: 3, changes: {}, translations: { en: { prompt: 'p3' }, es: { prompt: 'p4' } } }
    ]);
    expect(plan.newQuestions).toBe(1);
  });

  test('a column of seconds fills one question per row', () => {
    const plan = planPaste('60\n45', { row: 2, column: 3 }, questions, languages);

    expect(plan.questions.map((q) => [q.index, q.changes])).toEqual([
      [1, { seconds: 60 }],
      [2, { seconds: 45 }]
    ]);
  });

  test('a True/False question’s Answer column is its clarification', () => {
    const plan = planPaste('prompt\tclar', { row: 2, column: 6 }, questions, languages);

    expect(plan.questions[0]?.translations).toEqual({ en: { prompt: 'prompt', clarification: 'clar' } });
  });

  test('pasting copied rows back gives the same values', () => {
    const copied = encodeTsv(copyRows(questions, languages, { r0: 0, r1: 5, c0: 0, c1: 7 }));
    const plan = planPaste(copied, { row: 0, column: 0 }, questions, languages);

    expect(plan.warnings).toEqual([]);
    expect(plan.questions).toEqual([]);
  });

  test('only values that differ are changes', () => {
    const plan = planPaste('Q1 en\tnew answer', { row: 0, column: 6 }, questions, languages);

    expect(plan.questions).toEqual([{ index: 0, changes: {}, translations: { en: { answer: 'new answer' } } }]);
  });

  test('a header row matches columns by name and rows by # and language', () => {
    const text = encodeTsv([
      ['Language', 'Prompt', '#'],
      ['es', 'nuevo', '2'],
      ['en', 'new', '2'],
      ['en', 'added', '9']
    ]);
    const plan = planPaste(text, { row: 0, column: 6 }, questions, languages);

    expect(plan.questions).toEqual([
      { index: 1, changes: {}, translations: { es: { prompt: 'nuevo' }, en: { prompt: 'new' } } },
      { index: 3, changes: {}, translations: { en: { prompt: 'added' } } }
    ]);
    expect(plan.newQuestions).toBe(1);
  });

  test('a header row with a column per language is one question per row', () => {
    const text = encodeTsv([
      ['Type', 'Prompt (EN)', 'Answer (EN)', 'Prompt (ES)', 'Prompt (FR)'],
      ['TF', 'Is it?', 'Because', '¿Es?', 'Est-ce ?']
    ]);
    const plan = planPaste(text, { row: 2, column: 1 }, questions, languages);

    expect(plan.questions).toEqual([
      {
        index: 1,
        changes: {},
        translations: { en: { prompt: 'Is it?', clarification: 'Because' }, es: { prompt: '¿Es?' } }
      }
    ]);
    expect(plan.warnings).toEqual(['Columns for fr weren’t pasted: the event has no such language.']);
  });

  test('warns about bad values and rows that disagree, and keeps Fill in the blank points', () => {
    const text = encodeTsv([
      ['FB', '5', 'soon'],
      ['FB', '4', '30']
    ]);
    const plan = planPaste(text, { row: 0, column: 1 }, questions, languages);

    expect(plan.questions[0]?.changes).toEqual({ type: 'FB' });
    expect(plan.warnings).toContain('Question 1: Seconds must be a positive number.');
  });

  test('columns past Answer are dropped with a warning', () => {
    const plan = planPaste('a\tb\tc', { row: 0, column: 6 }, questions, languages);

    expect(plan.warnings).toEqual(['1 column past Answer wasn’t pasted.']);
  });
});

describe('slides among the questions (#25)', () => {
  const slide = (number: number, type: GridSlide['type'], content: string, seconds = 0): GridSlide => ({
    kind: 'slide',
    number,
    type,
    content,
    seconds
  });

  // Rows: S1 (0), question 1 (1–2), S2 (3), question 2 (4–5).
  const items: GridItem[] = [
    slide(1, 'slide', 'Welcome'),
    question(1),
    slide(2, 'pause', 'Break', 300),
    question(2, 'TF')
  ];

  test('a slide is one row: S#, its type, a pause slide’s countdown, its text in Prompt', () => {
    const rows = copyAllRows(items, languages);

    expect(rows[1]).toEqual(['S1', 'Slide', '', '', '', '', 'Welcome', '']);
    expect(rows[2]![0]).toBe('1');
    expect(rows[4]).toEqual(['S2', 'Pause', '', '5:00', '', '', 'Break', '']);
    expect(rows).toHaveLength(1 + 1 + 2 + 1 + 2);
    // Only the question columns: one row per question and slide.
    expect(copyRows(items, languages, { r0: 0, r1: 5, c0: 0, c1: 1 })).toEqual([
      ['S1', 'Slide'],
      ['1', 'Points'],
      ['S2', 'Pause'],
      ['2', 'True/False']
    ]);
  });

  test('pasting into a slide’s cells changes its text, countdown and type; it can’t become a question', () => {
    expect(planPaste('New text\nQ1 changed', { row: 3, column: 6 }, items, languages)).toMatchObject({
      slides: [{ index: 2, changes: { content: 'New text' } }],
      questions: [{ index: 3, translations: { en: { prompt: 'Q1 changed' } } }],
      warnings: []
    });
    expect(planPaste('2:00\t', { row: 3, column: 3 }, items, languages).slides).toEqual([
      { index: 2, changes: { seconds: 120 } }
    ]);

    const plan = planPaste('Slide\nFB', { row: 3, column: 1 }, items, languages);
    expect(plan.slides).toEqual([{ index: 2, changes: { type: 'slide' } }]);
    expect(plan.questions).toEqual([{ index: 3, changes: { type: 'FB' }, translations: {} }]);

    expect(planPaste('Points\tx', { row: 0, column: 1 }, items, languages).warnings).toEqual([
      'Slide 1 can’t become a question: “Points” wasn’t pasted.'
    ]);
    expect(planPaste('Pause\tx', { row: 1, column: 1 }, items, languages).warnings).toContain(
      'Question 1 can’t become a slide: “Pause” wasn’t pasted.'
    );
  });

  test('copying everything and pasting it back changes nothing', () => {
    const copied = encodeTsv(copyAllRows(items, languages));

    expect(planPaste(copied, { row: 0, column: 0 }, items, languages)).toEqual({
      questions: [],
      newQuestions: 0,
      slides: [],
      newSlides: 0,
      warnings: []
    });
  });

  test('rows of type Slide or Pause past the end are new slides, in order with new questions', () => {
    const text =
      '#\tType\tPoints\tSeconds\tLanguage\tPrompt\tAnswer\n\tPause\t\t1:00\t\tLunch\t\n\tP\t1\t30\ten\tNew Q\tA';
    const plan = planPaste(text, { row: 6, column: 0 }, items, languages);

    expect(plan).toMatchObject({
      slides: [{ index: 4, changes: { type: 'pause', seconds: 60, content: 'Lunch' } }],
      newSlides: 1,
      questions: [{ index: 5, translations: { en: { prompt: 'New Q', answer: 'A' } } }],
      newQuestions: 1,
      warnings: []
    });
  });

  test('a countdown is m:ss, either part optional, or seconds', () => {
    expect(['5:00', '5:', ':30', '90', '', '1:5'].map(parseDuration)).toEqual([300, 300, 30, 90, 0, 65]);
    expect(['soon', '-1', '1:2:3'].map(parseDuration)).toEqual([null, null, null]);
  });
});

describe('isSlideReference', () => {
  test('s and a slide number, either case, spaces allowed', () => {
    for (const value of ['s3', 'S12', ' s 3 ']) {
      expect(isSlideReference(value)).toBe(true);
    }

    for (const value of ['3', 's', 'slide 3', 's3a', '']) {
      expect(isSlideReference(value)).toBe(false);
    }
  });
});
