import { describe, expect, test } from 'bun:test';
import {
  copyAllRows,
  copyRows,
  encodeTsv,
  isBlock,
  parseTsv,
  parseType,
  planPaste,
  type GridQuestion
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
