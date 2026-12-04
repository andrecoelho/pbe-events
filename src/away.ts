// Away detection (#97), shared by the server, the Run page and the team page.
import type { AbsenceItem } from '@/types';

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

// "Q12 · answering", "Slide 3": what was on screen when an absence started (#108).
export function describeAbsenceItem(item: AbsenceItem | null) {
  if (!item) {
    return 'Before the first item';
  }

  if (item.type === 'question') {
    const phase = { reading: 'reading', prompt: 'answering', answer: 'answer shown' }[item.phase];
    return `Q${item.number} · ${phase}`;
  }

  return `${item.type === 'pause' ? 'Pause slide' : 'Slide'} ${item.number}`;
}
