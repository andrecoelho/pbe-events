// Away detection (#97), shared by the server, the Run page and the team page.

// How much of an absence counts: only the time beyond the grace period (seconds), for every absence.
export function countedAwayMs(awayMs: number, gracePeriod: number) {
  return Math.max(Math.round(awayMs) - gracePeriod * 1000, 0);
}

// "0:12", "12:05": a time away on the Run page.
export function formatAwayClock(ms: number) {
  const seconds = Math.max(Math.floor(ms / 1000), 0);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

// "20 s", "2 min 5 s": a time away on the team page. Whole seconds rounded down, like the Run page's clock, so both
// screens show the same number.
export function formatAwaySeconds(ms: number) {
  const seconds = Math.max(Math.floor(ms / 1000), 0);

  if (seconds < 60) {
    return `${seconds} s`;
  }

  const rest = seconds % 60;
  return rest ? `${Math.floor(seconds / 60)} min ${rest} s` : `${seconds / 60} min`;
}
