import { DEFAULT_TIERS, placementOf, referencePointsOf, validTiers, withCutoff } from '@/resultsTiers';
import { describe, expect, test } from 'bun:test';

describe('results tiers (#94, #114)', () => {
  test('places by whole-number percentages of the reference, with the cutoffs given', () => {
    expect(placementOf(9, 10, DEFAULT_TIERS)).toBe('first');
    expect(placementOf(8, 10, DEFAULT_TIERS)).toBe('second');
    expect(placementOf(7, 10, DEFAULT_TIERS)).toBe('third');
    expect(placementOf(11, 10, DEFAULT_TIERS)).toBe('over');

    const generous = { reference: null, firstPlacePercent: 85, secondPlacePercent: 70 };

    expect(placementOf(17, 20, generous)).toBe('first');
    expect(placementOf(14, 20, generous)).toBe('second');
    expect(placementOf(13, 20, generous)).toBe('third');
  });

  test('the reference never goes above the max points', () => {
    expect(referencePointsOf(null, 40)).toBe(40);
    expect(referencePointsOf(30, 40)).toBe(30);
    expect(referencePointsOf(50, 40)).toBe(40);
  });

  test('a cutoff moves to a whole percent between its neighbours', () => {
    expect(withCutoff(DEFAULT_TIERS, 'first', 84.6)).toEqual({ ...DEFAULT_TIERS, firstPlacePercent: 85 });
    expect(withCutoff(DEFAULT_TIERS, 'first', 50).firstPlacePercent).toBe(81);
    expect(withCutoff(DEFAULT_TIERS, 'first', 120).firstPlacePercent).toBe(99);
    expect(withCutoff(DEFAULT_TIERS, 'second', 95).secondPlacePercent).toBe(89);
    expect(withCutoff(DEFAULT_TIERS, 'second', -10).secondPlacePercent).toBe(1);
  });

  test('valid tiers', () => {
    expect(validTiers(DEFAULT_TIERS)).toBe(true);
    expect(validTiers({ reference: 12, firstPlacePercent: 99, secondPlacePercent: 1 })).toBe(true);
    expect(validTiers({ ...DEFAULT_TIERS, reference: 0 })).toBe(false);
    expect(validTiers({ ...DEFAULT_TIERS, reference: 2.5 })).toBe(false);
    expect(validTiers({ ...DEFAULT_TIERS, firstPlacePercent: 100 })).toBe(false);
    expect(validTiers({ ...DEFAULT_TIERS, secondPlacePercent: 90 })).toBe(false);
  });
});
