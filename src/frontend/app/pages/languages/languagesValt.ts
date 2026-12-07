import { trackSaves, type SaveStateValue } from '@/frontend/components/SaveState';
import { api, type ApiResult, type Outcome } from '@/frontend/utils/api';
import { proxy } from 'valtio';

export interface Language {
  id: string;
  code: string;
  name: string;
  // #rrggbb (#8)
  color: string;
}

export type LanguageColumn = 'code' | 'name';

interface LanguagesStore {
  initialized: boolean;
  eventId: string;
  eventName: string;
  languages: Language[];
  // A row added with Add Language, saved once it has both a code and a name.
  draft: { code: string; name: string } | null;
  // The event's run is in progress or paused, so the server refuses every change (#12).
  locked: boolean;
  saveState: SaveStateValue;
}

const LABELS: Record<LanguageColumn, string> = { code: 'code', name: 'name' };

export class LanguagesValt {
  store: LanguagesStore;
  private track: ReturnType<typeof trackSaves>;

  constructor() {
    this.store = proxy<LanguagesStore>({
      initialized: false,
      eventId: '',
      eventName: '',
      languages: [],
      draft: null,
      locked: false,
      saveState: 'idle'
    });
    this.track = trackSaves(this.store);
  }

  // api(), noticing when the server says the languages are locked: a run started while this page was open (#12).
  private async api<T = unknown>(...args: Parameters<typeof api>): Promise<ApiResult<T>> {
    const result = await (args[1]?.method ? this.track(api<T>(...args)) : api<T>(...args));

    if (!result.ok && result.status === 423) {
      this.store.locked = true;
    }

    return result;
  }

  async init(eventId: string) {
    const result = await this.api<{ eventName: string; questionsLocked: boolean; languages: Language[] }>(
      `/api/events/${eventId}/languages`
    );

    if (!result.ok) {
      return { ok: false, error: `Couldn’t load the languages. ${result.error}` } as const;
    }

    this.store.eventId = eventId;
    this.store.locked = result.data.questionsLocked;
    this.store.eventName = result.data.eventName;
    this.store.languages = result.data.languages;
    this.store.initialized = true;

    return { ok: true } as const;
  }

  // Saves an edited Code or Name cell.
  async saveCell(id: string, column: LanguageColumn, text: string): Promise<Outcome> {
    const language = this.store.languages.find((l) => l.id === id);
    const value = text.trim();

    if (!language || value === language[column]) {
      return { ok: true };
    }

    if (value === '') {
      return { ok: false, error: `A language’s ${LABELS[column]} can’t be empty.` };
    }

    const before = language[column];

    language[column] = value;

    const result = await this.api(`/api/events/${this.store.eventId}/languages`, {
      method: 'PATCH',
      json: { id, code: language.code, name: language.name }
    });

    if (!result.ok) {
      language[column] = before;
      return { ok: false, error: result.error };
    }

    this.sort();

    return { ok: true };
  }

  // Saves a language's color (#8), which can change even while the event runs.
  async saveColor(id: string, color: string): Promise<Outcome> {
    const language = this.store.languages.find((l) => l.id === id);

    if (!language || color === language.color) {
      return { ok: true };
    }

    const before = language.color;

    language.color = color;

    const result = await this.api(`/api/events/${this.store.eventId}/languages/color`, {
      method: 'PATCH',
      json: { id, color }
    });

    if (!result.ok) {
      language.color = before;
      return { ok: false, error: result.error };
    }

    return { ok: true };
  }

  startDraft() {
    this.store.draft ??= { code: '', name: '' };
  }

  discardDraft() {
    this.store.draft = null;
  }

  // Fills in the draft row; once it has a code and a name, adds the language.
  async saveDraftCell(column: LanguageColumn, text: string): Promise<Outcome> {
    const draft = this.store.draft;

    if (!draft) {
      return { ok: true };
    }

    draft[column] = text.trim();

    if (!draft.code || !draft.name) {
      return { ok: true };
    }

    const result = await this.addLanguage(draft.code, draft.name);

    if (result.ok) {
      this.store.draft = null;
    }

    return result;
  }

  async addLanguage(code: string, name: string): Promise<Outcome> {
    // The server picks a color the event isn't using yet.
    const result = await this.api<{ id: string; color: string }>(`/api/events/${this.store.eventId}/languages`, {
      method: 'POST',
      json: { code: code.trim(), name: name.trim() }
    });

    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    this.store.languages.push({ id: result.data.id, code: code.trim(), name: name.trim(), color: result.data.color });
    this.sort();

    return { ok: true };
  }

  async deleteLanguage(id: string): Promise<Outcome> {
    const result = await this.api(`/api/events/${this.store.eventId}/languages`, { method: 'DELETE', json: { id } });

    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    this.store.languages = this.store.languages.filter((l) => l.id !== id);

    return { ok: true };
  }

  // In code order, as the server lists them.
  private sort() {
    this.store.languages.sort((a, b) => a.code.localeCompare(b.code));
  }
}
