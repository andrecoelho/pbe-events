import { describe, expect, test } from 'bun:test';
import { filterOptions, stepIndex } from './gridSelect';

const types = [
  { value: 'P', label: 'Points' },
  { value: 'TF', label: 'True/False' },
  { value: 'FB', label: 'Fill in the blank' }
];

const labels = (typed: string) => filterOptions(types, typed).map((option) => option.label);

describe('filterOptions', () => {
  test('nothing typed keeps every option, in order', () => {
    expect(labels('')).toEqual(['Points', 'True/False', 'Fill in the blank']);
    expect(labels('  ')).toEqual(['Points', 'True/False', 'Fill in the blank']);
  });

  test('a label that starts with what is typed comes first', () => {
    expect(labels('t')).toEqual(['True/False']);
    expect(labels('F')).toEqual(['Fill in the blank']);
    expect(labels('fill')).toEqual(['Fill in the blank']);
  });

  test('matches the code, and from two letters on any word of the label', () => {
    expect(labels('blank')).toEqual(['Fill in the blank']);
    expect(labels('fa')).toEqual(['True/False']);
    expect(labels('i')).toEqual([]);
    expect(labels('fb')).toEqual(['Fill in the blank']);
    expect(labels('tf')).toEqual(['True/False']);
  });

  test('nothing matches', () => {
    expect(labels('x')).toEqual([]);
  });
});

describe('stepIndex', () => {
  test('moves and wraps around', () => {
    expect(stepIndex(0, 1, 3)).toBe(1);
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, -1, 3)).toBe(2);
  });

  test('from nothing highlighted, starts at an end', () => {
    expect(stepIndex(-1, 1, 3)).toBe(0);
    expect(stepIndex(-1, -1, 3)).toBe(2);
  });

  test('an empty list has nothing to highlight', () => {
    expect(stepIndex(0, 1, 0)).toBe(-1);
  });
});

describe('filterOptions accents (#28)', () => {
  test('typing without accents finds labels with them', () => {
    const teams = [
      { value: 't1', label: '1 · Eagles' },
      { value: 't3', label: '3 · Águilas' }
    ];

    expect(filterOptions(teams, 'ag').map((option) => option.value)).toEqual(['t3']);
  });
});
