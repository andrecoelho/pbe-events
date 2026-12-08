import { allTags } from '@/eventTags';
import { api } from '@/frontend/utils/api';
import { createContext, useContext } from 'react';
import { proxy } from 'valtio';

import type { EventListEntry } from '@/types';
import type { EventListFilters, EventSort } from './eventListView';

export type PBEEvent = EventListEntry;

export interface EventsStore extends EventListFilters {
  initialized: boolean;
  events: PBEEvent[];
}

// The sort, the selected tags and the Archived filter are kept between visits (#72, #116); the search isn't.
const VIEW_KEY = 'pbe.events.view';

type SavedView = Pick<EventListFilters, 'sort' | 'tags' | 'showArchived'>;

function savedView(): SavedView {
  try {
    const view = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}');

    return {
      sort: ['name', 'newest', 'tag'].includes(view.sort) ? view.sort : 'name',
      tags: Array.isArray(view.tags) ? view.tags.filter((t: unknown) => typeof t === 'string') : [],
      showArchived: view.showArchived === true
    };
  } catch {
    return { sort: 'name', tags: [], showArchived: false };
  }
}

export class EventsValt {
  store: EventsStore;

  constructor() {
    this.store = proxy<EventsStore>({
      initialized: false,
      events: [],
      query: '',
      ...savedView()
    });
  }

  // Loads the list, or reloads it after a change (a new or duplicated event comes back with its counts).
  async init() {
    const result = await api<{ events: PBEEvent[] }>('/api/events');

    if (!result.ok) {
      return { ok: false, error: `Couldn’t load your events. ${result.error}` } as const;
    }

    this.store.events = result.data.events;
    this.store.initialized = true;
    this.pruneTags();

    return { ok: true } as const;
  }

  // These throw an Error with a message to show when the server refuses or can't be reached.

  async createEvent(name: string) {
    await this.request('/api/events', { method: 'POST', json: { name } });
    await this.init();
  }

  async renameEvent(id: string, newName: string) {
    await this.request(`/api/events/${id}`, { method: 'PATCH', json: { name: newName } });

    const event = this.store.events.find((e) => e.id === id);

    if (event) {
      event.name = newName;
      this.store.events.sort((a, b) => a.name.localeCompare(b.name));
    }
  }

  async deleteEvent(id: string) {
    await this.request(`/api/events/${id}`, { method: 'DELETE' });

    this.store.events = this.store.events.filter((e) => e.id !== id);
    this.pruneTags();
  }

  async duplicateEvent(id: string, name: string) {
    await this.request(`/api/events/${id}/duplicate`, { method: 'POST', json: { name } });
    await this.init();
  }

  setQuery(query: string) {
    this.store.query = query;
  }

  // Selects the tag, or unselects it if it is selected.
  toggleTag(tag: string) {
    const key = tag.toLocaleLowerCase();
    const selected = this.store.tags.some((t) => t.toLocaleLowerCase() === key);

    this.store.tags = selected
      ? this.store.tags.filter((t) => t.toLocaleLowerCase() !== key)
      : [...this.store.tags, tag];
    this.saveView();
  }

  // Clear all: the search, the tags and the Archived filter.
  clearFilters() {
    this.store.query = '';
    this.store.tags = [];
    this.store.showArchived = false;
    this.saveView();
  }

  setSort(sort: EventSort) {
    this.store.sort = sort;
    this.saveView();
  }

  setShowArchived(showArchived: boolean) {
    this.store.showArchived = showArchived;
    this.saveView();
  }

  async setTags(id: string, tags: string[]) {
    const result = await this.request<{ tags: string[] }>(`/api/events/${id}/tags`, { method: 'PUT', json: { tags } });
    const event = this.store.events.find((e) => e.id === id);

    if (event) {
      event.tags = result.tags;
    }

    this.pruneTags();
  }

  async setArchived(id: string, archived: boolean) {
    const result = await this.request<{ archivedAt: string | null }>(`/api/events/${id}/archive`, {
      method: 'PUT',
      json: { archived }
    });
    const event = this.store.events.find((e) => e.id === id);

    if (event) {
      event.archivedAt = result.archivedAt;
    }
  }

  // A selected tag that no event has any more would hide every event: drop it.
  private pruneTags() {
    const existing = new Set(allTags(this.store.events).map((t) => t.toLocaleLowerCase()));
    const tags = this.store.tags.filter((t) => existing.has(t.toLocaleLowerCase()));

    if (tags.length !== this.store.tags.length) {
      this.store.tags = tags;
      this.saveView();
    }
  }

  private saveView() {
    const { sort, tags, showArchived } = this.store;

    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify({ sort, tags, showArchived } satisfies SavedView));
    } catch {
      // Private browsing can refuse storage; the choice then lasts until the page is left.
    }
  }

  private async request<T>(path: string, options: Parameters<typeof api>[1]) {
    const result = await api<T>(path, options);

    if (!result.ok) {
      throw new Error(result.error);
    }

    return result.data;
  }
}

export const EventsValtContext = createContext<EventsValt>(new EventsValt());
export const useEventsValt = () => useContext(EventsValtContext);
