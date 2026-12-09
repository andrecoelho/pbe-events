import { trackSaves, type SaveStateValue } from '@/frontend/components/SaveState';
import { api, type Outcome } from '@/frontend/utils/api';
import { hasAssignment, NO_ASSIGNMENT, parseQuestionSet, type Assignment } from '@/judgeAssignments';
import { proxy } from 'valtio';

export type AssignmentTeam = { id: string; number: number; name: string; languageId: string };
export type AssignmentLanguage = { id: string; code: string; name: string; color: string };

export type Role = 'owner' | 'admin' | 'judge';

export interface Permission {
  userId: string;
  roleId: Role;
  email: string;
  firstName: string;
  lastName: string;
  avatarUrl?: string;
}

interface PermissionsStore {
  initialized: boolean;
  eventId: string;
  eventName: string;
  permissions: Permission[];
  // Judges' assignments (#28) by user id, and what they're made of.
  assignments: Record<string, Assignment>;
  questions: { id: string; number: number }[];
  teams: AssignmentTeam[];
  languages: AssignmentLanguage[];
  // The judges whose Assignments row is open.
  openAssignments: string[];
  // The email typed into the row Add User opens, until it finds someone.
  draft: { email: string } | null;
  saveState: SaveStateValue;
}

// A role typed into the Role cell: "admin", "Judge", "j", …. Owners can't be made here (#90).
export function parseRole(value: string): 'admin' | 'judge' | null {
  const wanted = value.trim().toLowerCase();

  if (wanted !== '' && 'admin'.startsWith(wanted)) {
    return 'admin';
  }

  if (wanted !== '' && 'judge'.startsWith(wanted)) {
    return 'judge';
  }

  return null;
}

export class PermissionsValt {
  store: PermissionsStore;
  private track: ReturnType<typeof trackSaves>;

  constructor() {
    this.store = proxy<PermissionsStore>({
      initialized: false,
      eventId: '',
      eventName: '',
      permissions: [],
      assignments: {},
      questions: [],
      teams: [],
      languages: [],
      openAssignments: [],
      draft: null,
      saveState: 'idle'
    });
    this.track = trackSaves(this.store);
  }

  async init(eventId: string) {
    const result = await api<{
      eventName: string;
      permissions: Permission[];
      assignments: Record<string, Assignment>;
      questions: PermissionsStore['questions'];
      teams: AssignmentTeam[];
      languages: AssignmentLanguage[];
    }>(`/api/events/${eventId}/permissions`);

    if (!result.ok) {
      return { ok: false, error: `Couldn’t load the permissions. ${result.error}` } as const;
    }

    this.store.eventId = eventId;
    this.store.eventName = result.data.eventName;
    this.store.permissions = result.data.permissions;
    this.store.assignments = result.data.assignments;
    this.store.questions = result.data.questions;
    this.store.teams = result.data.teams;
    this.store.languages = result.data.languages;
    this.store.initialized = true;

    return { ok: true } as const;
  }

  // Saves an edited Role cell.
  async saveRole(userId: string, text: string): Promise<Outcome> {
    const permission = this.store.permissions.find((p) => p.userId === userId);

    if (!permission || permission.roleId === 'owner') {
      return { ok: true };
    }

    const roleId = parseRole(text);

    if (!roleId) {
      return { ok: false, error: `“${text.trim()}” isn’t a role. Type admin or judge.` };
    }

    if (roleId === permission.roleId) {
      return { ok: true };
    }

    const before = permission.roleId;

    permission.roleId = roleId;

    const result = await this.track(
      api(`/api/events/${this.store.eventId}/permissions`, { method: 'PATCH', json: { userId, roleId } })
    );

    if (!result.ok) {
      permission.roleId = before;
      return { ok: false, error: result.error };
    }

    return { ok: true };
  }

  assignmentOf(userId: string): Assignment {
    return this.store.assignments[userId] ?? NO_ASSIGNMENT;
  }

  toggleAssignments(userId: string) {
    const open = this.store.openAssignments;

    this.store.openAssignments = open.includes(userId) ? open.filter((id) => id !== userId) : [...open, userId];
  }

  // Saves one dimension of a judge's assignment (#28). A question set that can't be read isn't saved.
  async saveAssignment(userId: string, change: Partial<Assignment>): Promise<Outcome> {
    const before = this.assignmentOf(userId);
    const next = { ...before, ...change };

    if (change.questions !== undefined) {
      next.questions = change.questions.trim();

      if (next.questions === before.questions) {
        return { ok: true };
      }

      const parsed = parseQuestionSet(
        next.questions,
        this.store.questions.map((question) => question.number)
      );

      if (!parsed.ok) {
        return { ok: false, error: `The questions weren’t saved. ${parsed.error}` };
      }
    }

    this.store.assignments[userId] = next;

    const result = await this.track(
      api<{ assignment: Assignment }>(`/api/events/${this.store.eventId}/permissions/assignment`, {
        method: 'PUT',
        json: { userId, ...next }
      })
    );

    if (!result.ok) {
      this.store.assignments[userId] = before;
      return { ok: false, error: result.error };
    }

    this.store.assignments[userId] = result.data.assignment;

    return { ok: true };
  }

  // Empties a judge's whole assignment and closes its row.
  async clearAssignment(userId: string): Promise<Outcome> {
    this.store.openAssignments = this.store.openAssignments.filter((id) => id !== userId);

    if (!hasAssignment(this.assignmentOf(userId))) {
      return { ok: true };
    }

    const before = this.assignmentOf(userId);

    this.store.assignments[userId] = NO_ASSIGNMENT;

    const result = await this.track(
      api<{ assignment: Assignment }>(`/api/events/${this.store.eventId}/permissions/assignment`, {
        method: 'PUT',
        json: { userId, ...NO_ASSIGNMENT }
      })
    );

    if (!result.ok) {
      this.store.assignments[userId] = before;
      return { ok: false, error: result.error };
    }

    this.store.assignments[userId] = result.data.assignment;

    return { ok: true };
  }

  startDraft() {
    this.store.draft ??= { email: '' };
  }

  discardDraft() {
    this.store.draft = null;
  }

  // Looks up the email typed into the new row and gives that person the judge role, the one with the least
  // access; the Role cell changes it. Resolves with their id, to edit their role next.
  async addByEmail(text: string): Promise<{ ok: true; userId?: string } | { ok: false; error: string }> {
    const email = text.trim();

    if (!this.store.draft) {
      return { ok: true };
    }

    this.store.draft.email = email;

    if (email === '') {
      return { ok: true };
    }

    const found = await api<{ user: { id: string; firstName: string; lastName: string; avatarUrl?: string } }>(
      `/api/users?email=${encodeURIComponent(email)}`
    );

    if (!found.ok) {
      return {
        ok: false,
        error: found.status === 404 ? `No one has an account with the email ${email}.` : found.error
      };
    }

    const { id: userId, firstName, lastName, avatarUrl } = found.data.user;

    if (this.store.permissions.some((p) => p.userId === userId)) {
      this.store.draft = null;
      return { ok: false, error: `${firstName} ${lastName} already has a role on this event.` };
    }

    const result = await this.track(
      api(`/api/events/${this.store.eventId}/permissions`, { method: 'POST', json: { userId, roleId: 'judge' } })
    );

    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    this.store.permissions.push({ userId, roleId: 'judge', email, firstName, lastName, avatarUrl });
    this.store.draft = null;

    return { ok: true, userId };
  }

  async deletePermission(userId: string): Promise<Outcome> {
    const result = await this.track(
      api(`/api/events/${this.store.eventId}/permissions`, { method: 'DELETE', json: { userId } })
    );

    if (!result.ok) {
      return { ok: false, error: result.error };
    }

    this.store.permissions = this.store.permissions.filter((p) => p.userId !== userId);

    return { ok: true };
  }
}
