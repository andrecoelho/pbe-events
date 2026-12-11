import { nextSort, type Sort } from '@/frontend/components/SortHeader';
import { api, type Outcome } from '@/frontend/utils/api';
import type {
  AdminEventResponse,
  AdminEventSort,
  AdminEventsResponse,
  AdminUserResponse,
  AdminUserSort,
  AdminUsersResponse,
  Announcement,
  AuditLogEntry,
  AuditLogResponse,
  HealthResponse,
  LiveConnectionsResponse,
  ResetLinkResponse
} from '@/types';
import { createContext, useContext } from 'react';
import { proxy } from 'valtio';

// How often the live data refreshes while the page is open.
const REFRESH_MS = 5000;

// Data read from the server every few seconds.
type Polled<T> = {
  loaded: boolean;
  // Why the last refresh failed, while it keeps failing.
  error: string | null;
  data: T | null;
};

export type AdminStore = {
  connections: Polled<LiveConnectionsResponse>;
  event: Polled<AdminEventResponse>;
  health: Polled<HealthResponse>;
  // The announcement as saved (#62); `data` is null when there's none.
  announcement: { loaded: boolean; error: string | null; data: Announcement | null; showing: boolean };
  auditLog: {
    loaded: boolean;
    loading: boolean;
    error: string | null;
    entries: AuditLogEntry[];
    // Where the next (older) page starts; null when there's none.
    nextBefore: string | null;
  };
  users: {
    query: string;
    // The column the table is sorted by (name at first); null: by email.
    sort: AdminUserSort | null;
    loaded: boolean;
    error: string | null;
    data: AdminUsersResponse | null;
  };
  events: {
    query: string;
    // The column the table is sorted by (name at first); null: newest first.
    sort: AdminEventSort | null;
    loaded: boolean;
    // Loading the next 50 (Load more).
    loadingMore: boolean;
    error: string | null;
    data: AdminEventsResponse | null;
  };
  user: {
    loaded: boolean;
    error: string | null;
    data: AdminUserResponse | null;
    // The last reset link made on this page, shown until the page changes (the server keeps only its hash).
    resetLink: { url: string; expiresAt: string } | null;
  };
};

const empty = () => ({ loaded: false, error: null, data: null });

const sameSort = (a: Sort<string> | null, b: Sort<string> | null) =>
  a?.column === b?.column && a?.direction === b?.direction;

// A search's query string: ?q=, and sort=&dir= when the table is sorted.
const searchParams = (query: string, sort: { column: string; direction: string } | null) =>
  new URLSearchParams({ q: query, ...(sort && { sort: sort.column, dir: sort.direction }) });

export class AdminValt {
  store: AdminStore;

  constructor() {
    this.store = proxy<AdminStore>({
      connections: empty(),
      event: empty(),
      health: empty(),
      announcement: { loaded: false, error: null, data: null, showing: false },
      auditLog: { loaded: false, loading: false, error: null, entries: [], nextBefore: null },
      users: { query: '', sort: { column: 'name', direction: 'asc' }, loaded: false, error: null, data: null },
      events: {
        query: '',
        sort: { column: 'name', direction: 'asc' },
        loaded: false,
        loadingMore: false,
        error: null,
        data: null
      },
      user: { loaded: false, error: null, data: null, resetLink: null }
    });
  }

  private async load<K extends 'connections' | 'event' | 'health'>(key: K, path: string) {
    const result = await api<NonNullable<AdminStore[K]['data']>>(path);
    const polled = this.store[key];

    if (result.ok) {
      polled.data = result.data as AdminStore[K]['data'];
      polled.error = null;
    } else if (result.status === 403 && key === 'event') {
      polled.error = 'You can only see the events you own or are an admin of.';
    } else {
      polled.error = result.error;
    }

    polled.loaded = true;
  }

  loadConnections = () => this.load('connections', '/api/admin/connections');

  async loadAnnouncement() {
    const store = this.store.announcement;
    const result = await api<{ announcement: Announcement | null; showing: boolean }>('/api/admin/announcement');

    if (result.ok) {
      store.data = result.data.announcement;
      store.showing = result.data.showing;
      store.error = null;
    } else {
      store.error = result.error;
    }

    store.loaded = true;
  }

  async saveAnnouncement(announcement: Pick<Announcement, 'message' | 'level' | 'endsAt'>): Promise<Outcome> {
    const result = await api<{ announcement: Announcement }>('/api/admin/announcement', {
      method: 'PUT',
      json: announcement
    });

    if (!result.ok) {
      return result;
    }

    this.store.announcement.data = result.data.announcement;
    this.store.announcement.showing = true;

    return { ok: true };
  }

  async clearAnnouncement(): Promise<Outcome> {
    const result = await api('/api/admin/announcement', { method: 'DELETE' });

    if (!result.ok) {
      return result;
    }

    this.store.announcement.data = null;
    this.store.announcement.showing = false;

    return { ok: true };
  }

  loadHealth = () => this.load('health', '/api/admin/health');

  loadEvent = (eventId: string) => this.load('event', `/api/admin/events/${eventId}`);

  // Events matching the search (#59). Only the latest search's answer is kept.
  async searchEvents(query: string) {
    const events = this.store.events;

    events.query = query;

    const sort = events.sort && { ...events.sort };
    const result = await api<AdminEventsResponse>(`/api/admin/events?${searchParams(query, sort)}`);

    if (events.query !== query || !sameSort(events.sort, sort)) {
      return;
    }

    if (result.ok) {
      events.data = result.data;
      events.error = null;
    } else {
      events.error = result.error;
    }

    events.loaded = true;
  }

  // Join or leave the event as a super admin, or transfer its ownership (#59); then the event again.
  async manageEvent(eventId: string, action: 'join' | 'leave' | 'transfer', email?: string): Promise<Outcome> {
    const result = await api(`/api/admin/events/${eventId}/${action}`, {
      method: 'POST',
      json: action === 'transfer' ? { email } : undefined
    });

    await this.loadEvent(eventId);

    return result.ok ? { ok: true } : result;
  }

  // Users matching the search (#58), in the table's sort. Only the latest search's answer is kept.
  async searchUsers(query: string) {
    const users = this.store.users;

    users.query = query;

    const sort = users.sort && { ...users.sort };
    const result = await api<AdminUsersResponse>(`/api/admin/users?${searchParams(query, sort)}`);

    if (users.query !== query || !sameSort(users.sort, sort)) {
      return;
    }

    if (result.ok) {
      users.data = result.data;
      users.error = null;
    } else {
      users.error = result.error;
    }

    users.loaded = true;
  }

  // The next 50 events of the search, after the ones shown. Dropped if the search or sort changed meanwhile.
  async loadMoreEvents() {
    const events = this.store.events;
    const query = events.query;
    const sort = events.sort && { ...events.sort };
    const params = searchParams(query, sort);

    params.set('offset', String(events.data?.events.length ?? 0));
    events.loadingMore = true;

    const result = await api<AdminEventsResponse>(`/api/admin/events?${params}`);

    events.loadingMore = false;

    if (events.query !== query || !sameSort(events.sort, sort) || !events.data) {
      return;
    }

    if (result.ok) {
      // An event made since the last page could repeat one already shown.
      const ids = new Set(events.data.events.map((event) => event.id));

      events.data = {
        events: [...events.data.events, ...result.data.events.filter((event) => !ids.has(event.id))],
        more: result.data.more
      };
      events.error = null;
    } else {
      events.error = result.error;
    }
  }

  // An events column header clicked: sort by it ascending, then descending, then not at all (newest first).
  sortEvents(column: AdminEventSort['column']) {
    const events = this.store.events;

    events.sort = nextSort(events.sort, column);
    this.searchEvents(events.query);
  }

  // A users column header clicked: sort by it ascending, then descending, then not at all.
  sortUsers(column: AdminUserSort['column']) {
    const users = this.store.users;
    users.sort = nextSort(users.sort, column);
    this.searchUsers(users.query);
  }

  // The user's page opened: forget the last page's reset link.
  openUser(userId: string) {
    this.store.user.resetLink = null;

    return this.loadUser(userId);
  }

  async loadUser(userId: string) {
    const user = this.store.user;
    const result = await api<AdminUserResponse>(`/api/admin/users/${userId}`);

    if (result.ok) {
      user.data = result.data;
      user.error = null;
    } else {
      user.error = result.error;
    }

    user.loaded = true;
  }

  async saveUser(userId: string, details: { email: string; firstName: string; lastName: string }): Promise<Outcome> {
    const result = await api(`/api/admin/users/${userId}`, { method: 'PATCH', json: details });

    if (result.ok) {
      await this.loadUser(userId);
    }

    return result.ok ? { ok: true } : result;
  }

  // A user action (sign-out, disable, enable), then the user again.
  async userAction(userId: string, action: 'sign-out' | 'disable' | 'enable'): Promise<Outcome> {
    const result = await api(`/api/admin/users/${userId}/${action}`, { method: 'POST' });

    await this.loadUser(userId);

    return result.ok ? { ok: true } : result;
  }

  // Signs the user out on one device (#98), then loads the user again.
  async signOutSession(userId: string, key: string): Promise<Outcome> {
    const result = await api(`/api/admin/users/${userId}/sessions/${key}/sign-out`, { method: 'POST' });

    await this.loadUser(userId);

    return result.ok ? { ok: true } : result;
  }

  async createResetLink(userId: string): Promise<Outcome> {
    const result = await api<ResetLinkResponse>(`/api/admin/users/${userId}/reset-link`, { method: 'POST' });

    if (!result.ok) {
      return result;
    }

    this.store.user.resetLink = {
      url: `${window.location.origin}${result.data.path}`,
      expiresAt: result.data.expiresAt
    };

    return { ok: true };
  }

  // The audit log's newest page, or with `more` the next older one (#61).
  async loadAuditLog(more = false) {
    const log = this.store.auditLog;
    const query = more && log.nextBefore ? `?before=${encodeURIComponent(log.nextBefore)}` : '';

    log.loading = true;

    const result = await api<AuditLogResponse>(`/api/admin/audit-log${query}`);

    if (result.ok) {
      log.entries = more ? [...log.entries, ...result.data.entries] : result.data.entries;
      log.nextBefore = result.data.nextBefore;
      log.error = null;
    } else {
      log.error = result.error;
    }

    log.loaded = true;
    log.loading = false;
  }

  // Disconnect everyone (#100): pauses a run in progress and disconnects every screen until they click Reconnect.
  async disconnectEvent(eventId: string): Promise<Outcome> {
    const result = await api(`/api/admin/events/${eventId}/disconnect`, { method: 'POST' });

    await this.loadEvent(eventId);

    return result.ok ? { ok: true } : result;
  }

  // Disconnects the team's device (#57, #110).
  async disconnectTeam(eventId: string, teamId: string): Promise<Outcome> {
    const result = await api(`/api/admin/events/${eventId}/teams/${teamId}/disconnect`, { method: 'POST' });

    await this.loadEvent(eventId);

    return result.ok ? { ok: true } : result;
  }

  // Calls `load` now and every few seconds while the tab is visible. Returns the cleanup, for useEffect.
  poll(load: () => Promise<void>) {
    const refresh = () => {
      if (document.visibilityState === 'visible') {
        load();
      }
    };

    load();

    const timer = setInterval(refresh, REFRESH_MS);

    document.addEventListener('visibilitychange', refresh);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }
}

export const AdminValtContext = createContext<AdminValt>(new AdminValt());
export const useAdminValt = () => useContext(AdminValtContext);
