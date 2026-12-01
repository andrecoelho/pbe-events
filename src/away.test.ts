import { countedAwayMs, formatAwayClock, formatAwaySeconds } from '@/away';
import { describe, expect, test } from 'bun:test';

describe('away detection (#97)', () => {
  test('each absence counts only beyond the grace period', () => {
    expect(countedAwayMs(3000, 5)).toBe(0);
    expect(countedAwayMs(20_000, 5)).toBe(15_000);
    expect(countedAwayMs(1500, 0)).toBe(1500);
  });

  test('formats times away', () => {
    expect(formatAwayClock(12_400)).toBe('0:12');
    expect(formatAwayClock(725_000)).toBe('12:05');
    expect(formatAwaySeconds(20_000)).toBe('20 s');
    expect(formatAwaySeconds(125_000)).toBe('2 min 5 s');
    expect(formatAwaySeconds(120_000)).toBe('2 min');
  });
});
