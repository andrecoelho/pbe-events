import { api, type ApiResult, type Outcome } from '@/frontend/utils/api';
import { createContext, useContext } from 'react';
import { proxy } from 'valtio';

interface Language {
  id: string;
  code: string;
  name: string;
}

interface LanguagesStore {
  initialized: boolean;
  eventId: string;
  eventName: string;
  languages: Language[];
  // The event's run is in progress or paused, so the server refuses every change (#12).
  locked: boolean;
  editingId: string | null;
  editForm: {
    code: string;
    name: string;
  };
  errors: {
    code?: string;
    name?: string;
  };
}

export class LanguagesValt {
  store: LanguagesStore;

  constructor() {
    this.store = proxy({
      initialized: false,
      eventId: '',
      eventName: '',
      languages: [],
      locked: false,
      editingId: null,
      editForm: { code: '', name: '' },
      errors: {}
    } as LanguagesStore);
  }

  // api(), noticing when the server says the languages are locked: a run started while this page was open (#12).
  private async api<T = unknown>(...args: Parameters<typeof api>): Promise<ApiResult<T>> {
    const result = await api<T>(...args);

    if (!result.ok && result.status === 423) {
      this.store.locked = true;
    }

    return result;
  }

  async init(eventId: string) {
    const result = await this.api(`/api/events/${eventId}/languages`);

    if (!result.ok) {
      return { ok: false, error: `Couldn’t load the languages. ${result.error}` } as const;
    }

    const response = result.data as { eventName: string; questionsLocked: boolean; languages: Language[] };

    this.store.eventId = eventId;
    this.store.locked = response.questionsLocked;
    this.store.eventName = response.eventName;
    this.store.languages = response.languages;
    this.store.initialized = true;

    return { ok: true } as const;
  }

  startEdit(language: Language) {
    this.store.editingId = language.id;
    this.store.editForm = { code: language.code, name: language.name };
    this.store.errors = {};
  }

  cancelEdit() {
    this.store.editingId = null;
    this.store.editForm = { code: '', name: '' };
    this.store.errors = {};
  }

  updateEditForm(field: 'code' | 'name', value: string) {
    this.store.editForm[field] = value;
    // Clear error when user starts typing
    if (this.store.errors[field]) {
      delete this.store.errors[field];
    }
  }

  validate(): boolean {
    const errors: { code?: string; name?: string } = {};

    if (!this.store.editForm.code.trim()) {
      errors.code = 'Code is required';
    }

    if (!this.store.editForm.name.trim()) {
      errors.name = 'Name is required';
    }

    this.store.errors = errors;

    return Object.keys(errors).length === 0;
  }

  async saveEdit(): Promise<Outcome> {
    if (!this.validate()) {
      return { ok: false, error: 'Please fix validation errors' };
    }

    const result = await this.api(`/api/events/${this.store.eventId}/languages`, {
      method: 'PATCH',
      json: {
        id: this.store.editingId,
        code: this.store.editForm.code.trim(),
        name: this.store.editForm.name.trim()
      }
    });

    if (result.ok) {
      const language = this.store.languages.find((l) => l.id === this.store.editingId);

      if (language) {
        language.code = this.store.editForm.code.trim();
        language.name = this.store.editForm.name.trim();
      }

      this.cancelEdit();

      return { ok: true };
    }

    return { ok: false, error: result.error };
  }

  async addLanguage(code: string, name: string): Promise<Outcome> {
    const result = await this.api(`/api/events/${this.store.eventId}/languages`, {
      method: 'POST',
      json: { code: code.trim(), name: name.trim() }
    });

    if (result.ok) {
      const response = result.data as { id: string };
      this.store.languages.push({ id: response.id, code: code.trim(), name: name.trim() });
      // Sort by code
      this.store.languages.sort((a, b) => a.code.localeCompare(b.code));

      return { ok: true };
    }

    return { ok: false, error: result.error };
  }

  async deleteLanguage(id: string): Promise<Outcome> {
    const result = await this.api(`/api/events/${this.store.eventId}/languages`, { method: 'DELETE', json: { id } });

    if (result.ok) {
      this.store.languages = this.store.languages.filter((l) => l.id !== id);

      return { ok: true };
    }

    return { ok: false, error: result.error };
  }
}

export const LanguagesValtContext = createContext<LanguagesValt>(new LanguagesValt());
export const useLanguagesValt = () => useContext(LanguagesValtContext);
export type { Language };
