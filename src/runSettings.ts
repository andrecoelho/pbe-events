// A run's settings (#23), stored in runs.settings and shown and changed on the Run page. Shared by the server, which
// validates and stores them, and the Run page. Missing or invalid stored values read as their defaults, so a new
// setting needs no migration.
import { z } from 'zod';

const seconds = z.number().int().min(0).max(600);

export const DEFAULT_PAUSE_MESSAGE = 'The event is paused.';
const pauseMessage = z.string().trim().min(1, 'The pause message can’t be empty.').max(1000);

export const DEFAULT_COMPLETION_MESSAGE = 'The event is completed.\nThank you!';
const completionMessage = z.string().trim().min(1, 'The completion message can’t be empty.').max(1000);

// The pause message's countdown (#25) goes up to 99:59 (MAX_PAUSE_SECONDS in types.ts).
const pauseCountdown = z.number().int().min(1).max(5999);

// Each setting with its default. Settings apply when a question opens: changing one doesn't change a running timer.
export const RunSettingsSchema = z.object({
  // Moving on from a question's answer locks it. Off: questions stay unlocked until the host locks them (Complete
  // locks every answered question, and the Grade page can lock one).
  autoLock: z.boolean().default(true).catch(true),
  // Questions open with their time limit. Off: no time limit (the host can still start the timer).
  timers: z.boolean().default(true).catch(true),
  // Next (the answer) is allowed while a question's time is still running.
  earlyNext: z.boolean().default(false).catch(false),
  // Seconds after the time is up during which answers are still taken.
  gracePeriod: seconds.default(2).catch(2),
  // When the grace period ends, the answer is shown.
  autoAdvance: z.boolean().default(false).catch(false),
  // Away detection (#97): on/off, and how long a team can be away before it counts.
  awayDetection: z.boolean().default(false).catch(false),
  awayGracePeriod: seconds.default(5).catch(5),
  // What screens show while the event is paused (#25), unless it's paused on a pause slide.
  pauseMessage: pauseMessage.default(DEFAULT_PAUSE_MESSAGE).catch(DEFAULT_PAUSE_MESSAGE),
  // The last countdown set for the pause message (#115), in seconds: what its field shows.
  pauseCountdown: pauseCountdown.default(300).catch(300),
  // When the run completes (#115): every screen shows the completion message, or (off) keeps the item on screen.
  showCompletionMessage: z.boolean().default(true).catch(true),
  completionMessage: completionMessage.default(DEFAULT_COMPLETION_MESSAGE).catch(DEFAULT_COMPLETION_MESSAGE)
});

export type RunSettings = z.infer<typeof RunSettingsSchema>;

// What the host sends to change some settings: only valid values, only known settings.
export const RunSettingsUpdateSchema = z
  .object({
    autoLock: z.boolean(),
    timers: z.boolean(),
    earlyNext: z.boolean(),
    gracePeriod: seconds,
    autoAdvance: z.boolean(),
    awayDetection: z.boolean(),
    awayGracePeriod: seconds,
    pauseMessage,
    pauseCountdown,
    showCompletionMessage: z.boolean(),
    completionMessage
  })
  .partial()
  .strict();

export type RunSettingsUpdate = z.infer<typeof RunSettingsUpdateSchema>;

// Stored settings (any JSON) with the defaults filled in.
export function readRunSettings(stored: unknown): RunSettings {
  return RunSettingsSchema.parse(stored && typeof stored === 'object' ? stored : {});
}

export const DEFAULT_RUN_SETTINGS: RunSettings = readRunSettings({});
