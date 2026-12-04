import {
  formatQuestionSet,
  parseQuestionSet,
  questionSetFromNumbers,
  questionsInSet,
  resolvePart,
  uncoveredQuestions,
  type QuestionTerm
} from '@/judgeAssignments';
import { describe, expect, test } from 'bun:test';

const forty = Array.from({ length: 40 }, (_, i) => i + 1);

const terms = (text: string): QuestionTerm[] => {
  const result = parseQuestionSet(text, forty);

  if (!result.ok) {
    throw new Error(result.error);
  }

  return result.terms;
};

describe('parseQuestionSet', () => {
  test('reads singles, ranges, steps and odd/even, with any dash', () => {
    expect(questionsInSet(terms('1-3, 15, 22–23'), forty)).toEqual([1, 2, 3, 15, 22, 23]);
    expect(questionsInSet(terms('2/5'), forty)).toEqual([2, 7, 12, 17, 22, 27, 32, 37]);
    expect(questionsInSet(terms('10-20/5'), forty)).toEqual([10, 15, 20]);
    expect(questionsInSet(terms('even 21-26'), forty)).toEqual([22, 24, 26]);
    expect(questionsInSet(terms('ODD'), forty).slice(0, 3)).toEqual([1, 3, 5]);
  });

  test('an empty set is every question', () => {
    expect(questionsInSet(terms(' '), [3, 1, 2])).toEqual([1, 2, 3]);
  });

  test('formats the way it is saved', () => {
    expect(formatQuestionSet(terms('1 - 10,15 , 2/5, 10-40/5, odd 30-40, even'))).toBe(
      '1–10, 15, 2/5, 10–40/5, odd 30–40, even'
    );
  });

  test('flags questions that do not exist, backwards ranges and junk', () => {
    expect(parseQuestionSet('1-45', forty)).toEqual({ ok: false, error: 'There’s no question 45.' });
    expect(parseQuestionSet('10-1', forty)).toMatchObject({ ok: false, error: expect.stringContaining('backwards') });
    expect(parseQuestionSet('2/0', forty)).toMatchObject({ ok: false });
    expect(parseQuestionSet('abc', forty)).toMatchObject({ ok: false });
    expect(parseQuestionSet('odd 2-2', forty)).toEqual({ ok: false, error: '“odd 2-2” matches no question.' });
  });

  test('without question numbers, only the syntax is checked', () => {
    expect(parseQuestionSet('1-45').ok).toBe(true);
  });
});

describe('questionSetFromNumbers', () => {
  test('writes ranges, bridging numbers that are not questions', () => {
    expect(questionSetFromNumbers([1, 2, 3, 5, 9], forty)).toBe('1–3, 5, 9');
    expect(questionSetFromNumbers([3, 5], [1, 2, 3, 5, 6])).toBe('3–5');
  });
});

const questions = forty.map((number) => ({ id: `q${number}`, number }));
const teams = [1, 2, 3, 4].map((number) => ({ id: `t${number}`, number, languageId: number <= 2 ? 'en' : 'fr' }));
const languages = [
  { id: 'en', name: 'English' },
  { id: 'fr', name: 'French' }
];

describe('resolvePart', () => {
  test('no assignment is everything', () => {
    expect(resolvePart(null, questions, teams)).toEqual({ questionIds: null, teamIds: null });
  });

  test('teams and languages combine', () => {
    const part = resolvePart({ questions: '1-2', teamIds: ['t1', 't3'], languageIds: ['fr'] }, questions, teams);

    expect(part).toEqual({ questionIds: ['q1', 'q2'], teamIds: ['t3'] });
  });
});

describe('uncoveredQuestions', () => {
  test('one entry per question with a gap, with its teams described', () => {
    const parts = [
      resolvePart({ questions: '1-11, 13-39', teamIds: [], languageIds: [] }, questions, teams),
      resolvePart({ questions: '12', teamIds: [], languageIds: ['en'] }, questions, teams)
    ];
    const gaps = uncoveredQuestions(parts, questions, teams, languages);

    expect(gaps.map(({ number, description }) => ({ number, description }))).toEqual([
      { number: 12, description: 'French teams' },
      { number: 40, description: 'all teams' }
    ]);
    expect(gaps[1]!.teams).toHaveLength(teams.length);
  });

  test('none while a judge grades everything', () => {
    expect(uncoveredQuestions([{ questionIds: null, teamIds: null }], questions, teams, languages)).toEqual([]);
  });

  test('names the teams no judge covers', () => {
    const parts = [
      resolvePart({ questions: '1-30', teamIds: [], languageIds: [] }, questions, teams),
      resolvePart({ questions: '31-40', teamIds: [], languageIds: ['en'] }, questions, teams),
      resolvePart({ questions: '31-40', teamIds: ['t3'], languageIds: [] }, questions, teams)
    ];
    const gaps = uncoveredQuestions(parts, questions, teams, languages);

    expect(gaps.map((gap) => gap.number)).toEqual([31, 32, 33, 34, 35, 36, 37, 38, 39, 40]);
    expect(new Set(gaps.map((gap) => gap.description))).toEqual(new Set(['team 4']));
  });

  test('none without judges', () => {
    expect(uncoveredQuestions([], questions, teams, languages)).toEqual([]);
  });
});
