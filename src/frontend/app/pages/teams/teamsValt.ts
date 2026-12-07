import { api, type ApiResult, type Outcome } from '@/frontend/utils/api';
import { copyText } from '@/frontend/utils/clipboard';
import { joinLink } from '@/joinCode';
import { proxy } from 'valtio';
import { nextTeamName, parseLanguage, type Column, type PastePlan } from './teamsGrid';

export interface Language {
  id: string;
  code: string;
  name: string;
  // #rrggbb (#8)
  color: string;
}

export interface Team {
  id: string;
  name: string;
  number: number;
  languageId: string | null;
  // The code the team joins with (#44).
  joinCode: string;
}

export interface TeamsStore {
  initialized: boolean;
  eventId: string;
  eventName: string;
  copiedTeamIds: Set<string>;
  languages: Language[];
  // In number order.
  teams: Team[];
  // While the run is in progress or paused, team numbers can't change (#105).
  numbersLocked: boolean;
  saveState: 'idle' | 'saving' | 'saved' | 'failed';
}

export class TeamsValt {
  store: TeamsStore;
  private copyTimeouts: Map<string, NodeJS.Timeout> = new Map();
  // Changes in flight, for saveState.
  private saving = 0;
  private saveFailed = false;

  constructor() {
    this.store = proxy<TeamsStore>({
      initialized: false,
      eventId: '',
      eventName: '',
      languages: [],
      teams: [],
      copiedTeamIds: new Set(),
      numbersLocked: false,
      saveState: 'idle'
    });
  }

  // api(), with every change driving saveState.
  private async api<T = unknown>(...args: Parameters<typeof api>): Promise<ApiResult<T>> {
    this.saving++;
    this.store.saveState = 'saving';

    const result = await api<T>(...args);

    this.saving--;
    this.saveFailed ||= !result.ok;

    // A run started while this page was open: numbers are locked now.
    if (!result.ok && result.status === 423) {
      this.store.numbersLocked = true;
    }

    if (this.saving === 0) {
      this.store.saveState = this.saveFailed ? 'failed' : 'saved';
      this.saveFailed = false;
    }

    return result;
  }

  async init(eventId: string) {
    const result = await api<{ eventName: string; teams: Team[]; languages: Language[]; numbersLocked: boolean }>(
      `/api/events/${eventId}/teams`
    );

    if (!result.ok) {
      return { ok: false, error: `Couldn’t load the teams. ${result.error}` } as const;
    }

    this.store.eventId = eventId;
    this.store.eventName = result.data.eventName;
    this.store.languages = result.data.languages;
    this.store.teams = result.data.teams;
    this.store.numbersLocked = result.data.numbersLocked;
    this.store.initialized = true;

    return { ok: true } as const;
  }

  // Adds a team named "Team N" in the first language, for the Add Team button and Tab past the last row.
  async addTeam(): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
    const name = nextTeamName(this.store.teams);
    const languageId = this.store.languages[0]?.id ?? '';
    const result = await this.api<{ id: string; number: number; joinCode: string }>(
      `/api/events/${this.store.eventId}/teams`,
      { method: 'POST', json: { name, languageId } }
    );

    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    const { id, number, joinCode } = result.data;

    this.store.teams.push({ id, name, number, languageId, joinCode });

    return { ok: true, id };
  }

  // Saves an edited #, Name or Language cell.
  async saveCell(teamId: string, column: Column, text: string): Promise<Outcome> {
    const team = this.store.teams.find((t) => t.id === teamId);
    const value = text.trim();

    if (column === 'number' && team) {
      return await this.moveTeam(team, value);
    }

    if (!team || (column !== 'name' && column !== 'language')) {
      return { ok: true };
    }

    let { name, languageId } = team;

    if (column === 'name') {
      if (value === '') {
        return { ok: false, error: 'Team name is required' };
      }

      name = value;
    } else {
      const language = parseLanguage(value, this.store.languages);

      if (!language) {
        const names = this.store.languages.map((l) => l.name).join(', ');

        return { ok: false, error: `“${value}” isn’t one of the event’s languages (${names}).` };
      }

      languageId = language.id;
    }

    if (name === team.name && languageId === team.languageId) {
      return { ok: true };
    }

    const before = { name: team.name, languageId: team.languageId };

    team.name = name;
    team.languageId = languageId;

    const result = await this.api(`/api/events/${this.store.eventId}/teams`, {
      method: 'PATCH',
      json: { id: team.id, name, number: team.number, languageId }
    });

    if (!result.ok) {
      Object.assign(team, before);
      return { ok: false, error: result.error };
    }

    return { ok: true };
  }

  // Gives the team the typed number (#105), as the questions table does: the team that had it, and the ones
  // between, move up or down one.
  private async moveTeam(team: Team, value: string): Promise<Outcome> {
    const count = this.store.teams.length;
    const number = Number(value);

    if (!Number.isInteger(number) || number < 1 || number > count) {
      return { ok: false, error: `The team number must be a whole number from 1 to ${count}.` };
    }

    if (number === team.number) {
      return { ok: true };
    }

    const result = await this.api(`/api/events/${this.store.eventId}/teams`, {
      method: 'PATCH',
      json: { id: team.id, name: team.name, number, languageId: team.languageId }
    });

    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    const from = team.number;

    for (const other of this.store.teams) {
      if (other.id === team.id) {
        other.number = number;
      } else if (number < from && other.number >= number && other.number < from) {
        other.number += 1;
      } else if (number > from && other.number > from && other.number <= number) {
        other.number -= 1;
      }
    }

    this.store.teams.sort((a, b) => a.number - b.number);

    return { ok: true };
  }

  // Saves a block pasted into the table in one request: all of it, or none.
  async applyPaste(plan: PastePlan): Promise<Outcome> {
    const result = await this.api<{ teams: Team[] }>(`/api/events/${this.store.eventId}/teams/batch`, {
      method: 'POST',
      json: { teams: plan.teams.map(({ id, name, languageId }) => ({ id, name, languageId })) }
    });

    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    this.store.teams = result.data.teams;

    return { ok: true };
  }

  async deleteTeam(id: string): Promise<Outcome> {
    const teamToDelete = this.store.teams.find((t) => t.id === id);

    if (!teamToDelete) {
      return { ok: false, error: 'Team not found' };
    }

    const result = await this.api(`/api/events/${this.store.eventId}/teams`, { method: 'DELETE', json: { id } });

    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    // Remove the team and close the gap in the numbering, as the server did.
    this.store.teams = this.store.teams.filter((t) => t.id !== id);
    this.store.teams.forEach((team) => {
      if (team.number > teamToDelete.number) {
        team.number -= 1;
      }
    });

    return { ok: true };
  }

  // Gives the team a new join code, as the Run screen does (#44): the old code and link stop working.
  async renewJoinCode(teamId: string): Promise<Outcome> {
    const result = await this.api<{ joinCode: string }>(`/api/events/${this.store.eventId}/teams/${teamId}/join-code`, {
      method: 'POST'
    });

    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    const team = this.store.teams.find((t) => t.id === teamId);

    if (team) {
      team.joinCode = result.data.joinCode;
    }

    return { ok: true };
  }

  // Copies the link the team joins with (/join/K7P4QX); the copy button shows a checkmark for 2 seconds.
  // When the browser refuses, returns the link so the page can show it.
  async copyTeamLink(teamId: string): Promise<{ ok: true } | { ok: false; link: string }> {
    const team = this.store.teams.find((t) => t.id === teamId);

    if (!team) {
      return { ok: true };
    }

    const link = joinLink(window.location.origin, team.joinCode);

    if (!(await copyText(link))) {
      return { ok: false, link };
    }

    // Restart the 2-second checkmark if the link was copied again.
    clearTimeout(this.copyTimeouts.get(teamId));

    this.copyTimeouts.set(
      teamId,
      setTimeout(() => {
        this.copyTimeouts.delete(teamId);
        this.store.copiedTeamIds = new Set([...this.store.copiedTeamIds].filter((id) => id !== teamId));
      }, 2000)
    );

    // A new Set, so the snapshot sees the change.
    this.store.copiedTeamIds = new Set(this.store.copiedTeamIds).add(teamId);

    return { ok: true };
  }

  cleanup() {
    this.copyTimeouts.forEach((timeout) => clearTimeout(timeout));
    this.copyTimeouts.clear();
  }
}
