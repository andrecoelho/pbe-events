import { describeActiveItem } from '@/server/routes/admin';
import type { ActiveItem } from '@/types';
import { describe, expect, test } from 'bun:test';

const prompt = {
  type: 'question',
  id: 'q3',
  number: 3,
  questionType: 'P',
  maxPoints: 2,
  phase: 'prompt',
  seconds: 30,
  locked: false,
  endsAt: null,
  pausedMs: null,
  gracePeriod: 0,
  isTimeUp: false,
  translations: [],
  answers: {}
} satisfies ActiveItem;

describe('describeActiveItem', () => {
  test('labels what the event shows', () => {
    expect(describeActiveItem(null)).toBeNull();
    expect(describeActiveItem({ type: 'slide', id: 's', number: 2, content: '' })).toBe('Slide 2');
    expect(describeActiveItem({ type: 'pause', id: 'p', number: 3, content: '', seconds: 60, endsAt: null })).toBe(
      'Pause slide 3'
    );
    expect(describeActiveItem({ ...prompt, phase: 'reading', translations: [] })).toBe('Question 3 · reading');
    expect(describeActiveItem(prompt)).toBe('Question 3 · answering');
    expect(describeActiveItem({ ...prompt, isTimeUp: true })).toBe('Question 3 · time up');
    expect(describeActiveItem({ ...prompt, isTimeUp: true, locked: true })).toBe('Question 3 · locked');
    const answer = {
      answerId: 'a1',
      answerText: 'x',
      languageCode: 'en',
      teamId: 't1',
      teamNumber: 1,
      points: null,
      autoPoints: 1,
      challenged: false,
      grader: null
    };
    // Graded once every answer has a grader (#106); automatic points alone don't count.
    expect(describeActiveItem({ ...prompt, locked: true, answers: { t1: answer } })).toBe('Question 3 · locked');
    expect(
      describeActiveItem({
        ...prompt,
        locked: true,
        answers: { t1: { ...answer, grader: { userId: 'u', name: 'M', at: 1 } } }
      })
    ).toBe('Question 3 · graded');
  });
});
