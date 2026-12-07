import { toast } from '@/frontend/components/Toast';
import { WebSocketManager } from '@/frontend/components/WebSocketManager';
import { api, type Outcome } from '@/frontend/utils/api';
import { debounce } from '@/frontend/utils/debounce';
import type { AwayLogEntry, ResultsClientMessage, ServerMessage, TeamDeduction } from '@/types';
import { createContext, useContext } from 'react';
import { proxy } from 'valtio';
import {
  DEFAULT_TIERS,
  placementOf,
  referencePointsOf as referenceOf,
  validTiers,
  type Placement,
  type ResultsTiers
} from '@/resultsTiers';

export type TeamResult = {
  id: string;
  number: number;
  name: string;
  languageId: string;
  languageName: string;
  languageCode: string;
  // #rrggbb (#8)
  languageColor: string;
  // The points scored, before the deduction (#108).
  points: number;
  deduction: TeamDeduction | null;
  // The final points: the points minus the deduction. Ranks, percentages and tiers use them.
  totalPoints: number;
  // Final points as a percentage of the event's max points.
  absPercentage: number;
  // Counted time away (#97, ms), and entry by entry (#108).
  awayMs: number;
  awayLog: readonly AwayLogEntry[];
};

export type ResultsSortKey = 'rank' | 'number' | 'name' | 'language' | 'awayMs';

// Competition ranking (1, 1, 3) by total points.
export const rankTeams = (teams: readonly TeamResult[]) => {
  const ranked = teams.toSorted(byScore);
  const ranks = new Map<string, number>();

  ranked.forEach((team, index) => {
    const previous = ranked[index - 1];

    ranks.set(team.id, previous && previous.totalPoints === team.totalPoints ? ranks.get(previous.id)! : index + 1);
  });

  return { ranked, ranks };
};

export type { Placement } from '@/resultsTiers';

// The points that count as 100%: the chosen reference, never above the event's max points.
export const referencePointsOf = ({ tiers, maxPoints }: { tiers: ResultsTiers; maxPoints: number }) =>
  referenceOf(tiers.reference, maxPoints);

export const percentOf = (points: number, referencePoints: number) =>
  referencePoints > 0 ? (points / referencePoints) * 100 : 0;

// Highest score first; ties by team number, so the order is stable as scores change.
export const byScore = (a: TeamResult, b: TeamResult) => b.totalPoints - a.totalPoints || a.number - b.number;

export type ResultsStore = {
  initialized: boolean;
  eventId: string;
  eventName: string;
  maxPoints: number;
  // Questions with answers no person has graded yet (#106): the results are final at 0.
  questionsBeingGraded: number;
  // The 100% reference and the place cutoffs (#114), saved with the event.
  tiers: ResultsTiers;
  // Show each team's time away (#97): away detection is on, or a team has some.
  showAway: boolean;
  teams: TeamResult[];
  // Connected for live updates.
  live: boolean;
  // An organizer disconnected everyone (#100): the page waits for Reconnect.
  stopped: boolean;
  sortKey: ResultsSortKey;
  sortDescending: boolean;
};

export class ResultsValt {
  store: ResultsStore;
  private ws: WebSocketManager<ResultsClientMessage> | null = null;
  // Counts loads, so an older one that answers late doesn't overwrite a newer one.
  private loadCount = 0;
  private wasConnected = false;
  // Tiers changed here and not saved yet (or being dragged): a reload keeps them rather than the saved ones.
  private tiersPending = false;
  private tiersSaveCount = 0;

  constructor() {
    this.store = proxy<ResultsStore>({
      initialized: false,
      eventId: '',
      eventName: '',
      maxPoints: 0,
      questionsBeingGraded: 0,
      tiers: { ...DEFAULT_TIERS },
      showAway: false,
      teams: [],
      live: false,
      stopped: false,
      sortKey: 'rank',
      sortDescending: false
    });
  }

  async init(eventId: string) {
    this.store.initialized = false;
    this.store.eventId = eventId;

    const loaded = await this.load();

    if (!loaded.ok) {
      return loaded;
    }

    this.store.initialized = true;
    this.connect();

    return { ok: true } as const;
  }

  // Loads the totals; a reload keeps the 100% reference and doesn't show the loading state.
  private async load(): Promise<Outcome> {
    const loadNumber = ++this.loadCount;
    const result = await api<{
      eventName: string;
      maxPoints: number | string;
      questionsBeingGraded: number;
      awayDetection: boolean;
      tiers: ResultsTiers;
      teams: (Omit<TeamResult, 'points' | 'totalPoints' | 'absPercentage'> & { totalPoints: number | string })[];
    }>(`/api/events/${this.store.eventId}/results`);

    if (loadNumber !== this.loadCount) {
      return { ok: true };
    }

    if (!result.ok) {
      return { ok: false, error: `Couldn’t load the results. ${result.error}` };
    }

    const response = result.data;

    this.store.eventName = response.eventName;
    this.store.maxPoints = Number(response.maxPoints);
    this.store.questionsBeingGraded = response.questionsBeingGraded;

    if (!this.tiersPending && validTiers(response.tiers)) {
      this.store.tiers = response.tiers;
    }

    this.store.teams = response.teams.map((team) => {
      const points = Number(team.totalPoints);
      const totalPoints = Math.max(points - (team.deduction?.points ?? 0), 0);

      return { ...team, points, totalPoints, absPercentage: percentOf(totalPoints, this.store.maxPoints) };
    });
    this.store.showAway =
      response.awayDetection || this.store.teams.some((team) => team.awayMs > 0 || team.awayLog.length > 0);

    return { ok: true };
  }

  // Live updates (#27): the server says when totals may have changed (points given, a new answer, a run
  // started over); a burst of those reloads once. Changes while the socket was down were missed, so it reloads
  // each time it connects again.
  private connect() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = new URL('/event-run/ws', `${protocol}//${window.location.host}`);

    wsUrl.search = new URLSearchParams({ role: 'results', eventId: this.store.eventId }).toString();

    this.ws = new WebSocketManager<ResultsClientMessage>(
      wsUrl.toString(),
      (status) => {
        this.store.live = status === 'connected';
        this.store.stopped = status === 'stopped';

        if (status === 'connected') {
          if (this.wasConnected) {
            this.reloadSoon();
          }

          this.wasConnected = true;
        }
      },
      (message: ServerMessage) => {
        if (message.type === 'RESULTS_CHANGED') {
          this.reloadSoon();
        }
      }
    );

    this.ws.connect();
  }

  private reloadSoon = debounce(async () => {
    const loaded = await this.load();

    if (!loaded.ok) {
      toast.show({ type: 'error', message: loaded.error });
    }
  }, 500);

  cleanup = () => {
    this.ws?.destroy();
    this.ws = null;
  };

  // Clicking the sorted column again reverses it.
  sortBy(key: ResultsSortKey) {
    if (this.store.sortKey === key) {
      this.store.sortDescending = !this.store.sortDescending;
    } else {
      this.store.sortKey = key;
      this.store.sortDescending = false;
    }
  }

  get referencePoints() {
    return referencePointsOf(this.store);
  }

  // A whole number from 1 up to the event's max points; the max points (or null) is the official default.
  setReference(points: number | null) {
    if (points === null || points >= this.store.maxPoints) {
      this.setTiers({ ...this.store.tiers, reference: null });
    } else if (Number.isInteger(points) && points > 0) {
      this.setTiers({ ...this.store.tiers, reference: points });
    }
  }

  // The official tiers: the event's max points as 100%, and the default cutoffs.
  resetTiers() {
    this.setTiers({ ...DEFAULT_TIERS });
  }

  // Shows new tiers at once and saves them shortly after the last change (a drag sends many). With save false
  // (while dragging), they're only shown; the drop saves them.
  setTiers(tiers: ResultsTiers, save = true) {
    const { reference, firstPlacePercent, secondPlacePercent } = this.store.tiers;

    this.tiersPending = true;

    if (
      tiers.reference !== reference ||
      tiers.firstPlacePercent !== firstPlacePercent ||
      tiers.secondPlacePercent !== secondPlacePercent
    ) {
      this.store.tiers = tiers;
    }

    if (save) {
      this.saveTiersSoon();
    }
  }

  private saveTiersSoon = debounce(async () => {
    const saveNumber = ++this.tiersSaveCount;
    const result = await api(`/api/events/${this.store.eventId}/results/tiers`, {
      method: 'PUT',
      json: this.store.tiers
    });

    // A newer change waits for its own save.
    if (saveNumber !== this.tiersSaveCount) {
      return;
    }

    this.tiersPending = false;

    if (!result.ok) {
      toast.show({ type: 'error', message: `Couldn’t save the tiers. ${result.error}` });
    }
  }, 400);

  // Sets, changes or clears (null) a team's deduction in points (#108), shown at once; the results reload when the
  // server says so, or put back the saved one if it failed.
  async saveDeduction(teamId: string, points: number | null): Promise<Outcome> {
    const team = this.store.teams.find((t) => t.id === teamId);

    if (!team || (team.deduction?.points ?? null) === points) {
      return { ok: true };
    }

    team.deduction = points === null ? null : { points, updatedByName: '', updatedAt: new Date().toISOString() };
    team.totalPoints = Math.max(team.points - (points ?? 0), 0);
    team.absPercentage = percentOf(team.totalPoints, this.store.maxPoints);

    const url = `/api/events/${this.store.eventId}/results/teams/${teamId}/deduction`;
    const result = await api(url, points === null ? { method: 'DELETE' } : { method: 'PUT', json: { points } });

    this.reloadSoon();

    if (!result.ok) {
      return { ok: false, error: `Couldn’t save the deduction. ${result.error}` };
    }

    return { ok: true };
  }

  downloadResultsCSV() {
    const PLACE_LABEL: Record<Placement, string> = { over: '1st', first: '1st', second: '2nd', third: '3rd' };
    const rows = [
      [
        'Team Number',
        'Team Name',
        'Language',
        'Points',
        'Deduction',
        'Final Points',
        'Max Points',
        'Max Percentage',
        '100% Points',
        'Percentage',
        'Place',
        'Time Away (seconds)'
      ],
      ...this.store.teams.map((team) => [
        team.number.toString(),
        team.name,
        team.languageName,
        team.points.toString(),
        (team.deduction?.points ?? 0).toString(),
        team.totalPoints.toString(),
        this.store.maxPoints.toString(),
        `${team.absPercentage.toFixed(2)}%`,
        this.referencePoints.toString(),
        `${percentOf(team.totalPoints, this.referencePoints).toFixed(2)}%`,
        PLACE_LABEL[placementOf(team.totalPoints, this.referencePoints, this.store.tiers)],
        Math.floor(team.awayMs / 1000).toString()
      ])
    ];

    // Quotes in a name or a deduction's note are doubled, as CSV escapes them.
    const csv = rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');

    a.href = url;
    a.download = `${this.store.eventName.replace(/[^a-z0-9]/gi, '_')}_results.csv`;

    a.click();
    URL.revokeObjectURL(url);
  }

  async downloadRawAnswersCSV() {
    const result = await api<any>(`/api/events/${this.store.eventId}/results/raw`);

    if (!result.ok) {
      return { ok: false, error: `Couldn’t download the answers. ${result.error}` } as const;
    }

    const response = result.data;

    const rows = [
      ['Question Number', 'Team Number', 'Team Name', 'Language', 'Answer', 'Points', '100% Points', 'Max Points'],
      ...response.answers.map((answer: any) => [
        answer.questionNumber.toString(),
        answer.teamNumber.toString(),
        answer.teamName,
        answer.languageName,
        answer.answer,
        answer.points.toString(),
        this.referencePoints.toString(),
        this.store.maxPoints.toString()
      ])
    ];

    const csv = rows.map((row) => row.map((cell: any) => `"${cell}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');

    a.href = url;
    a.download = `${this.store.eventName.replace(/[^a-z0-9]/gi, '_')}_raw_answers.csv`;

    a.click();
    URL.revokeObjectURL(url);

    return { ok: true } as const;
  }
}

export const ResultsValtContext = createContext<ResultsValt>(new ResultsValt());
export const useResultsValt = () => useContext(ResultsValtContext);
