import { answerGradedText, questionGradedText } from '@/frontend/app/pages/grade/gradingText';
import { gradingSummary } from '@/grading';
import type { Grader } from '@/types';
import { describe, expect, test } from 'bun:test';

const time = (at: number) => `${at}:00`;
const maria: Grader = { userId: 'm', name: 'Maria Silva', at: 10 };
const joe: Grader = { userId: 'j', name: 'Joe Doe', at: 11 };
const answers = (...graders: (Grader | null)[]) =>
  graders.map((grader, i) => ({ answerId: `a${i}`, teamId: `t${i}`, grader }));

describe('Grade page wording (#106)', () => {
  test('says who graded a question', () => {
    expect(questionGradedText(gradingSummary([]), time)).toBe('No answers yet');
    expect(questionGradedText(gradingSummary(answers(null, null)), time)).toBe('Not graded yet');
    expect(questionGradedText(gradingSummary(answers(maria, maria)), time)).toBe('Graded by Maria, 10:00');
    expect(questionGradedText(gradingSummary(answers(maria, null, null)), time)).toBe('Maria (1 team) · 2 teams left');
    expect(questionGradedText(gradingSummary(answers(maria, joe)), time)).toBe('Graded by Maria, Joe');
    // Two graders with the same first name get their full names.
    const mariaLima: Grader = { userId: 'l', name: 'Maria Lima', at: 12 };
    expect(questionGradedText(gradingSummary(answers(maria, mariaLima, null)), time)).toBe(
      'Maria Silva (1 team), Maria Lima (1 team) · 1 team left'
    );
    expect(questionGradedText(gradingSummary(answers({ ...maria, userId: null, name: null })), time)).toBe(
      'Graded by unknown, 10:00'
    );
  });

  test('says who graded a team’s points', () => {
    expect(answerGradedText({ grader: maria, points: 2, autoPoints: null }, time)).toBe(
      'Graded by Maria Silva at 10:00'
    );
    expect(answerGradedText({ grader: null, points: null, autoPoints: 1 }, time)).toBe(
      'Graded automatically; not confirmed by a judge yet'
    );
    expect(answerGradedText({ grader: null, points: null, autoPoints: null }, time)).toBe('Not graded yet');
  });
});
