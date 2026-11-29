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
  test('splits on | with or without spaces, and keeps commas inside a part', () => {
    expect(answerParts('Shadrach | Meshach|Abednego')).toEqual(['Shadrach', 'Meshach', 'Abednego']);
    expect(answerParts('Lord’s Supper, hungry, drunk')).toEqual(['Lord’s Supper, hungry, drunk']);
    expect(answerParts('  ')).toEqual([]);
  });
});

describe('translationProblem', () => {
  test('accepts one part per blank', () => {
    expect(translationProblem('____ and ____', 'a | b')).toBeNull();
  });

  test('reports a prompt with no blanks', () => {
    expect(translationProblem('No blanks here', 'a')).toContain('no blanks');
  });

  test('reports a part count that differs from the blank count', () => {
    expect(translationProblem('____, ____ and ____', 'Own, one, well-being')).toBe(
      '3 blanks but 1 answer part: give one part per blank, separated by |.'
    );
    expect(translationProblem('____', '')).toBe('1 blank but 0 answer parts: give one part per blank, separated by |.');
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
