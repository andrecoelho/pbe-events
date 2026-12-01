import { answersInPart, gradingSummary, isQuestionGraded, judgeProgress } from '@/grading';
import type { Grader } from '@/types';
import { describe, expect, test } from 'bun:test';

const maria = (at: number): Grader => ({ userId: 'm', name: 'Maria Silva', at });
const joe = (at: number): Grader => ({ userId: 'j', name: 'Joe Doe', at });

const answer = (team: string, grader: Grader | null, answered = true) => ({
  answerId: answered ? `a-${team}` : null,
  teamId: team,
  grader
});

describe('grading (#106)', () => {
  test('a question is fully graded when it has answers and every one has a grader', () => {
    expect(isQuestionGraded({})).toBe(false);
    expect(isQuestionGraded({ t1: answer('t1', null, false) })).toBe(false);
    expect(isQuestionGraded({ t1: answer('t1', maria(1)), t2: answer('t2', null) })).toBe(false);
    expect(isQuestionGraded({ t1: answer('t1', maria(1)), t2: answer('t2', null, false) })).toBe(true);
  });

  test('sums up who graded the answers, in the order they started', () => {
    const answers = [answer('t1', joe(5)), answer('t2', maria(2)), answer('t3', maria(9)), answer('t4', null)];

    expect(gradingSummary(answers)).toEqual({
      answered: 4,
      graded: 3,
      complete: false,
      graders: [
        { name: 'Maria Silva', count: 2 },
        { name: 'Joe Doe', count: 1 }
      ],
      lastGradedAt: 9
    });
  });

  test('a judge’s part is the given teams, or every team', () => {
    const answers = { t1: answer('t1', null), t2: answer('t2', null), t3: answer('t3', null, false) };

    expect(answersInPart(answers).map((a) => a.teamId)).toEqual(['t1', 't2']);
    expect(answersInPart(answers, new Set(['t2', 't3'])).map((a) => a.teamId)).toEqual(['t2']);
  });

  test('a judge’s progress counts questions done in their part, whoever graded them', () => {
    const questions: { id: string; number: number; answers: Record<string, ReturnType<typeof answer>> }[] = [
      { id: 'q3', number: 3, answers: { t1: answer('t1', null), t2: answer('t2', joe(1)) } },
      { id: 'q1', number: 1, answers: { t1: answer('t1', maria(1)), t2: answer('t2', joe(1)) } },
      { id: 'q2', number: 2, answers: { t1: answer('t1', null, false) } }
    ];

    expect(judgeProgress(questions)).toEqual({
      total: 2,
      done: 1,
      remaining: [{ id: 'q3', number: 3 }],
      notAnswered: 1
    });
    // With only team 2 in their part, question 3 is done too.
    expect(judgeProgress(questions, new Set(['t2']))).toMatchObject({ total: 2, done: 2, remaining: [] });
  });
});
