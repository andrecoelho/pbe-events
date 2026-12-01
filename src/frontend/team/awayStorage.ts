// Away detection (#97): the team page keeps its absences on the device (localStorage), so one isn't lost when the page
// goes away before the team is back: a reload, a search typed in the team page's own address bar, the tab closed and
// the event opened again in another, iOS discarding the tab. Every tab of the site on the device shares it.

// An absence still running: when it started in server time, and on this device's clock (a page that just loaded
// hasn't measured its offset from the server yet, so the time away is measured on the device's own clock).
export type OpenAbsence = { startedAt: number; deviceStartedAt: number };

// An absence that ended but the server hasn't answered for yet (server time, ms).
export type UnsentAbsence = { startedAt: number; endedAt: number };

type Stored = { open: OpenAbsence | null; unsent: UnsentAbsence[] };

const key = (teamId: string) => `pbe-away:${teamId}`;

// Storage can be missing or refuse (a private window, blocked site data): absences then live only in the page.
function read(teamId: string): Stored {
  try {
    const stored = JSON.parse(localStorage.getItem(key(teamId)) ?? 'null') as Partial<Stored> | null;

    return { open: stored?.open ?? null, unsent: Array.isArray(stored?.unsent) ? stored.unsent : [] };
  } catch {
    return { open: null, unsent: [] };
  }
}

function write(teamId: string, stored: Stored) {
  try {
    if (stored.open || stored.unsent.length > 0) {
      localStorage.setItem(key(teamId), JSON.stringify(stored));
    } else {
      localStorage.removeItem(key(teamId));
    }
  } catch {
    // See read().
  }
}

export function readAbsences(teamId: string) {
  return read(teamId);
}

export function saveOpenAbsence(teamId: string, open: OpenAbsence) {
  write(teamId, { ...read(teamId), open });
}

// The absence that started at `startedAt` ended: it's no longer open (unless another tab started a newer one), and it
// waits to be sent.
export function endOpenAbsence(teamId: string, absence: UnsentAbsence) {
  const stored = read(teamId);
  const open = stored.open?.startedAt === absence.startedAt ? null : stored.open;
  const unsent = [...stored.unsent.filter((u) => u.startedAt !== absence.startedAt), absence];

  write(teamId, { open, unsent });
}

// The server answered for the absence: it's done.
export function removeUnsentAbsence(teamId: string, startedAt: number) {
  const stored = read(teamId);

  write(teamId, { ...stored, unsent: stored.unsent.filter((u) => u.startedAt !== startedAt) });
}

// Drops whatever is stored (away detection is off).
export function clearAbsences(teamId: string) {
  write(teamId, { open: null, unsent: [] });
}
