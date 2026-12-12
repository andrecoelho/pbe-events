import { formatJoinCode, joinLink } from '@/joinCode';
import type { EventOverviewResponse } from '@/types';
import { api } from '@/frontend/utils/api';
import { copyText } from '@/frontend/utils/clipboard';
import { proxy } from 'valtio';

interface EventHomeStore {
  overview: EventOverviewResponse | null;
  error: string | null;
}

// How often the page refreshes, so the "Live now" badge follows teams joining and leaving.
export const REFRESH_MS = 15_000;

export class EventHomeValt {
  store: EventHomeStore;

  constructor() {
    this.store = proxy<EventHomeStore>({ overview: null, error: null });
  }

  async load(eventId: string) {
    const result = await api<EventOverviewResponse>(`/api/events/${eventId}/overview`);

    if (result.ok) {
      this.store.overview = result.data;
      this.store.error = null;
    } else if (!this.store.overview) {
      // A failed refresh keeps what's on screen; only the first load shows the error.
      this.store.error = result.error;
    }
  }

  // One line per team: "Team 1 · Eagles: K7P-4QX https://…/join/K7P4QX". Returns the text when the browser
  // refuses to copy, so the page can show it.
  async copyJoinCodes(): Promise<{ ok: true } | { ok: false; text: string }> {
    const teams = this.store.overview?.teams ?? [];
    const text = teams
      .map(
        (team) =>
          `Team ${team.number} · ${team.name}: ${formatJoinCode(team.joinCode)} ${joinLink(window.location.origin, team.joinCode)}`
      )
      .join('\n');

    return (await copyText(text)) ? { ok: true } : { ok: false, text };
  }

  // The presenter screen's /join link (#117). Returns the link when the browser refuses to copy.
  async copyPresenterLink(): Promise<{ ok: true } | { ok: false; text: string }> {
    const text = joinLink(window.location.origin, this.store.overview?.presenterCode ?? '');

    return (await copyText(text)) ? { ok: true } : { ok: false, text };
  }

  // A new presenter code: the old code and link stop working, and screens opened with them close.
  async renewPresenterCode(eventId: string): Promise<string | null> {
    const result = await api<{ presenterCode: string }>(`/api/events/${eventId}/presenter-code`, { method: 'POST' });

    if (!result.ok) {
      return result.error;
    }

    if (this.store.overview) {
      this.store.overview.presenterCode = result.data.presenterCode;
    }

    return null;
  }
}
