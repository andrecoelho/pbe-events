import {
  answerParts,
  blankCountMismatch,
  countBlanks,
  fillInTheBlankPoints,
  translationProblem
} from '@/fillInTheBlank';
import { describe, expect, test } from 'bun:test';

describe('countBlanks', () => {
  test('counts runs of 2 or more underscores, not single ones', () => {
    expect(countBlanks('Renamed ____, __ and ______.')).toBe(3);
    expect(countBlanks('snake_case has _ none')).toBe(0);
    expect(countBlanks('')).toBe(0);
  });
});

describe('answerParts', () => {
  test('splits on commas, with or without spaces', () => {
    expect(answerParts('Lord’s Supper, hungry,drunk', 3)).toEqual(['Lord’s Supper', 'hungry', 'drunk']);
    expect(answerParts('  ', 3)).toEqual([]);
  });

  test('with one blank, the whole answer is its part, commas and all', () => {
    expect(answerParts('Shadrach, Meshach and Abednego', 1)).toEqual(['Shadrach, Meshach and Abednego']);
  });

  test('a key with | splits on it instead, so a part can hold a comma', () => {
    expect(answerParts('Shadrach | Meshach|Abednego', 3)).toEqual(['Shadrach', 'Meshach', 'Abednego']);
    expect(answerParts('Shadrach, Meshach and Abednego | Babylon', 2)).toEqual([
      'Shadrach, Meshach and Abednego',
      'Babylon'
    ]);
  });
});

describe('translationProblem', () => {
  test('accepts one part per blank', () => {
    expect(translationProblem('____ and ____', 'a, b')).toBeNull();
    expect(translationProblem('____ and ____', 'a | b')).toBeNull();
    expect(translationProblem('____ were thrown in', 'Shadrach, Meshach and Abednego')).toBeNull();
  });

  test('reports a prompt with no blanks', () => {
    expect(translationProblem('No blanks here', 'a')).toContain('no blanks');
  });

  test('reports a part count that differs from the blank count', () => {
    expect(translationProblem('____, ____ and ____', 'Own, well-being')).toBe(
      '3 blanks but 2 answer parts: give one part per blank, separated by commas.'
    );
    expect(translationProblem('____', '')).toBe(
      '1 blank but 0 answer parts: give one part per blank, separated by commas.'
    );
  });
});

describe('blankCountMismatch', () => {
  test('is null when every language has the same number of blanks, ignoring empty prompts', () => {
    expect(
      blankCountMismatch([
        { lang: 'en', prompt: '__ and __' },
        { lang: 'es', prompt: '__ y __' },
        { lang: 'fr', prompt: '' }
      ])
    ).toBeNull();
  });

  test('lists each language’s count when they differ', () => {
    expect(
      blankCountMismatch([
        { lang: 'en', prompt: '__ and __' },
        { lang: 'es', prompt: '__' }
      ])
    ).toBe('en: 2, es: 1');
  });
});

describe('fillInTheBlankPoints', () => {
  test('is 1 point per blank, the largest count when languages disagree, and at least 1', () => {
    expect(fillInTheBlankPoints(['__, __ and __', '__, __ y __'])).toBe(3);
    expect(fillInTheBlankPoints(['__ and __', '__'])).toBe(2);
    expect(fillInTheBlankPoints(['No blanks'])).toBe(1);
    expect(fillInTheBlankPoints([])).toBe(1);
  });
});
