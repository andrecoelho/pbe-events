import { autoGrade, compareAnswer } from '@/autoGrade';
import { describe, expect, test } from 'bun:test';

describe('compareAnswer', () => {
  test('ignores case, punctuation and spaces', () => {
    expect(compareAnswer(' nebuchadnezzar. ', 'Nebuchadnezzar')).toBe('match');
    expect(compareAnswer('Abed-nego', 'Abednego')).toBe('match');
    expect(compareAnswer('Lords supper', 'Lord’s Supper')).toBe('match');
  });

  test('matches across accents but says so', () => {
    expect(compareAnswer('Ananias', 'Ananías')).toBe('accents');
    expect(compareAnswer('ANANÍAS', 'Ananías')).toBe('match');
  });

  test('a different or empty answer does not match', () => {
    expect(compareAnswer('Meshach', 'Shadrach')).toBe('no');
    expect(compareAnswer('', '')).toBe('no');
    expect(compareAnswer('...', 'Daniel')).toBe('no');
  });
});

describe('autoGrade', () => {
  test('True/False: full points for the right answer, 0 otherwise', () => {
    expect(autoGrade('TF', 'true', 'true', 2)).toEqual({ points: 2, accentsDiffer: false });
    expect(autoGrade('TF', 'true', 'false', 2)).toEqual({ points: 0, accentsDiffer: false });
  });

  test('Fill in the blank: 1 point per correct blank, in order', () => {
    expect(autoGrade('FB', 'Shadrach | Meshach | Abednego', 'shadrach | Meshach | Abed-nego', 3)).toEqual({
      points: 3,
      accentsDiffer: false
    });
    expect(autoGrade('FB', 'Shadrach | Meshach | Abednego', 'Shadrach | __ | Meshach', 3).points).toBe(1);
    expect(autoGrade('FB', 'Sadrac | Mesac | Abed-nego', 'Sadrac | Mesac', 3).points).toBe(2);
  });

  test('Fill in the blank keys separate their parts with commas; one blank keeps its commas', () => {
    expect(autoGrade('FB', 'Shadrach, Meshach, Abednego', 'Shadrach | Meshach | Abednego', 3).points).toBe(3);
    expect(autoGrade('FB', 'Shadrach, Meshach and Abednego', 'shadrach, meshach and abednego', 1).points).toBe(1);
  });

  test('Fill in the blank flags a blank that only matched without accents', () => {
    expect(autoGrade('FB', 'Daniel | Ananías', 'Daniel | Ananias', 2)).toEqual({ points: 2, accentsDiffer: true });
  });

  test('Points questions are left to judges', () => {
    expect(autoGrade('P', 'Ten days', 'Ten days', 1)).toEqual({ points: null, accentsDiffer: false });
  });
});
