import { toast } from '@/frontend/components/Toast';
import { WebSocketManager } from '@/frontend/components/WebSocketManager';
import { api, type Outcome } from '@/frontend/utils/api';
import { debounce } from '@/frontend/utils/debounce';
import type { ResultsClientMessage, ServerMessage } from '@/types';
import { createContext, useContext } from 'react';
import { proxy } from 'valtio';

export type TeamResult = {
  id: string;
  number: number;
  name: string;
  languageId: string;
  languageName: string;
  totalPoints: number;
  // Points as a percentage of the event's max points.
  absPercentage: number;
  // Counted time away (#97, ms).
  awayMs: number;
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

// PBE places teams by their percentage of a reference score that counts as 100%: 90% or more is 1st place, 80% or
// more 2nd, the rest 3rd. The official rules use the event's max points; organizers may pick a lower reference
// (often a team's score) to be generous, and then a team can be over 100% (still 1st place).
export type Placement = 'over' | 'first' | 'second' | 'third';

export const FIRST_PLACE_PERCENT = 90;
export const SECOND_PLACE_PERCENT = 80;

// Compared in whole numbers, so 9 of 10 is exactly 90%.
export const placementOf = (points: number, referencePoints: number): Placement =>
  points > referencePoints
    ? 'over'
    : points * 100 >= referencePoints * FIRST_PLACE_PERCENT
      ? 'first'
      : points * 100 >= referencePoints * SECOND_PLACE_PERCENT
        ? 'second'
        : 'third';

// The points that count as 100%: the chosen reference, never above the event's max points.
export const referencePointsOf = ({ reference, maxPoints }: { reference: number | null; maxPoints: number }) =>
  reference !== null && reference < maxPoints ? reference : maxPoints;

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
  // The points that count as 100% for placement; null is the event's max points (the official rule).
  reference: number | null;
  // Show each team's time away (#97): away detection is on, or a team has some.
  showAway: boolean;
  teams: TeamResult[];
  // Connected for live updates.
  live: boolean;
  sortKey: ResultsSortKey;
  sortDescending: boolean;
};

export class ResultsValt {
  store: ResultsStore;
  private ws: WebSocketManager<ResultsClientMessage> | null = null;
  // Counts loads, so an older one that answers late doesn't overwrite a newer one.
  private loadCount = 0;
  private wasConnected = false;

  constructor() {
    this.store = proxy<ResultsStore>({
      initialized: false,
      eventId: '',
      eventName: '',
      maxPoints: 0,
      questionsBeingGraded: 0,
      reference: null,
      showAway: false,
      teams: [],
      live: false,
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
      teams: (Omit<TeamResult, 'totalPoints' | 'absPercentage'> & { totalPoints: number | string })[];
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
    this.store.teams = response.teams.map((team) => ({
      ...team,
      totalPoints: Number(team.totalPoints),
      absPercentage: percentOf(Number(team.totalPoints), this.store.maxPoints)
    }));
    this.store.showAway = response.awayDetection || this.store.teams.some((team) => team.awayMs > 0);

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
      this.store.reference = null;
    } else if (Number.isInteger(points) && points > 0) {
      this.store.reference = points;
    }
  }

  downloadResultsCSV() {
    const PLACE_LABEL: Record<Placement, string> = { over: '1st', first: '1st', second: '2nd', third: '3rd' };
    const rows = [
      [
        'Team Number',
        'Team Name',
        'Language',
        'Total Points',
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
        team.totalPoints.toString(),
        this.store.maxPoints.toString(),
        `${team.absPercentage.toFixed(2)}%`,
        this.referencePoints.toString(),
        `${percentOf(team.totalPoints, this.referencePoints).toFixed(2)}%`,
        PLACE_LABEL[placementOf(team.totalPoints, this.referencePoints)],
        Math.floor(team.awayMs / 1000).toString()
      ])
    ];

    const csv = rows.map((row) => row.map((cell) => `"${cell}"`).join(',')).join('\n');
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
