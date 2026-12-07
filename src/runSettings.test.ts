import { DEFAULT_RUN_SETTINGS, readRunSettings, RunSettingsUpdateSchema } from '@/runSettings';
import { describe, expect, test } from 'bun:test';

describe('run settings (#23)', () => {
  test('defaults fill in what’s missing or invalid; unknown keys are dropped', () => {
    expect(DEFAULT_RUN_SETTINGS).toEqual({
      autoLock: true,
      timers: true,
      earlyNext: false,
      gracePeriod: 2,
      autoAdvance: false,
      awayDetection: false,
      awayGracePeriod: 5,
      pauseMessage: 'The event is paused.',
      pauseCountdown: 300,
      showCompletionMessage: true,
      completionMessage: 'The event is completed.\nThank you!'
    });
    expect(readRunSettings(null)).toEqual(DEFAULT_RUN_SETTINGS);
    expect(readRunSettings({ gracePeriod: 7, timers: 'yes', awayGracePeriod: -1, old: 1 })).toEqual({
      ...DEFAULT_RUN_SETTINGS,
      gracePeriod: 7
    });
  });

  test('an update takes only known settings with valid values', () => {
    expect(RunSettingsUpdateSchema.safeParse({ autoLock: false, gracePeriod: 600 }).success).toBe(true);
    expect(RunSettingsUpdateSchema.safeParse({}).success).toBe(true);

    for (const bad of [{ gracePeriod: 601 }, { gracePeriod: 1.5 }, { autoLock: 'no' }, { teleport: true }]) {
      expect(RunSettingsUpdateSchema.safeParse(bad).success).toBe(false);
    }
  });
});
