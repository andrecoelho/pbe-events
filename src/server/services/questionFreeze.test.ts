// The question freeze rules (#95).
import { editRefusal, structureRefusal } from '@/server/services/questionFreeze';
import { describe, expect, test } from 'bun:test';

describe('editRefusal', () => {
  const unanswered = { answered: false, graded: false };
  const answered = { answered: true, graded: false };
  const graded = { answered: true, graded: true };

  test('a question nobody answered can change in every way', () => {
    expect(editRefusal(3, unanswered, ['content', 'key'])).toBeNull();
  });

  test('an answered question can only have its key corrected', () => {
    expect(editRefusal(3, answered, ['key'])).toBeNull();
    expect(editRefusal(3, answered, ['content'])).toStartWith('Teams have answered question 3, so only its answer key');
    expect(editRefusal(3, answered, ['content', 'key'])).not.toBeNull();
  });

  test('a graded question’s key is locked until its grades are cleared', () => {
    expect(editRefusal(3, graded, ['key'])).toStartWith('Question 3 has been graded');
  });

  test('a change that changes nothing is never refused', () => {
    expect(editRefusal(3, graded, [])).toBeNull();
  });
});

describe('structureRefusal', () => {
  test('questions can be added, deleted and moved only with no run in progress and no answers', () => {
    expect(structureRefusal({ runInProgress: false, answerCount: 0 })).toBeNull();
    expect(structureRefusal({ runInProgress: true, answerCount: 0 })).toStartWith('The event is running');
    expect(structureRefusal({ runInProgress: false, answerCount: 2 })).toStartWith('Teams have answered');
  });
});
