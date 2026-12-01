import { api, type Outcome } from '@/frontend/utils/api';
import { toast } from '@/frontend/components/Toast';
import {
  NOT_CONNECTED,
  WebSocketManager,
  type MessageResult,
  type WebSocketStatus
} from '@/frontend/components/WebSocketManager';
import { itemRef, QUESTION_PHASES, questionItem, RUN_TITLE, sameItem } from '@/activeItems';
import { DEFAULT_RUN_SETTINGS, type RunSettings, type RunSettingsUpdate } from '@/runSettings';
import type { ActiveItem, Grader, HostClientMessage, RunQuestion, ServerMessage } from '@/types';
import { createContext, useContext } from 'react';
import { proxy } from 'valtio';

export interface TeamStatus {
  id: string;
  number: number;
  name: string;
  // Reconnecting: its connection dropped recently and its page is retrying (#48).
  status: 'offline' | 'reconnecting' | 'connected';
  // When the team was last connected (server time, ms), or null if not since the server started.
  lastSeenAt?: number | null;
  languageCode: string | null;
  // The code the team joins with (#44), and whether a device has joined with it.
  joinCode: string;
  hasDevice: boolean;
  // Away detection (#97): since when its page is away (server time, ms), or null; its counted time away (ms).
  awaySince?: number | null;
  awayMs?: number;
  // Not connected because its page went away (closed, reloaded, navigated elsewhere), not a dropped connection.
  leftPage?: boolean;
}

export type Question = RunQuestion;

export interface Slide {
  id: string;
  number: number;
  content: string;
}

interface Run {
  status: 'not_started' | 'in_progress' | 'paused' | 'completed';
  activeItem: ActiveItem | null;
}

interface RunStore {
  initialized: boolean;
  eventId: string;
  eventName: string;
  run: Run;
  // The run's settings (#23), as the server last sent them.
  settings: RunSettings;
  connectionState: WebSocketStatus;
  items: ActiveItem[];
  currentIndex: number;
  languages: Record<string, { id: string; code: string; name: string }>;
  teams: Record<string, TeamStatus>;
}

export class RunValt {
  store: RunStore;
  private ws: WebSocketManager<HostClientMessage> | null = null;
  tickTimer: number | null = null;

  constructor() {
    this.store = proxy({
      initialized: false,
      eventId: '',
      eventName: '',
      run: {
        status: 'not_started',
        activeItem: null
      },
      settings: { ...DEFAULT_RUN_SETTINGS },
      connectionState: 'init',
      items: [],
      currentIndex: -1,
      languages: {},
      teams: {}
    });
  }

  init = async (eventId: string): Promise<Outcome> => {
    const loaded = await this.loadEventData(eventId);

    if (!loaded.ok) {
      return loaded;
    }

    this.store.initialized = true;

    if (this.store.items.some((item) => item.type === 'question')) {
      this.connect();
    }

    return { ok: true } as const;
  };

  loadEventData = async (eventId: string): Promise<Outcome> => {
    const result = await api(`/api/events/${eventId}/run`);

    if (!result.ok) {
      return { ok: false, error: `Couldn’t load the run. ${result.error}` } as const;
    }

    const response = result.data as {
      eventName: string;
      titleRemarks: string | null;
      run: Run & { settings: RunSettings };
      questions: Question[];
      slides: Slide[];
      languages: Record<string, { id: string; code: string; name: string }>;
    };

    this.store.eventId = eventId;
    this.store.eventName = response.eventName;
    this.store.run = { status: response.run.status, activeItem: response.run.activeItem };
    this.store.settings = response.run.settings;
    this.store.languages = response.languages;

    // Every item the host steps through: the title, the slides, then each question's three steps. The server
    // builds what's on screen from the database (#95); these are for the list and its counts.
    const items: ActiveItem[] = [{ type: 'title', title: RUN_TITLE, remarks: response.titleRemarks }];

    for (const slide of response.slides) {
      items.push({ type: 'slide', number: slide.number, content: slide.content });
    }

    for (const question of response.questions) {
      items.push(...QUESTION_PHASES.map((phase) => questionItem(question, phase)));
    }

    this.store.items = items;

    const activeItem = response.run.activeItem;
    const index = activeItem ? items.findIndex((item) => sameItem(item, activeItem)) : -1;

    this.store.currentIndex = index !== -1 ? index : 0;

    return { ok: true } as const;
  };

  connect = () => {
    if (this.ws) {
      this.ws.connect();
    } else {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = new URL('/event-run/ws', `${protocol}//${window.location.host}`);

      wsUrl.search = new URLSearchParams({ role: 'host', eventId: this.store.eventId }).toString();

      this.ws = new WebSocketManager<HostClientMessage>(
        wsUrl.toString(),
        this.onStatusChange,
        this.onMessage,
        this.onEventReset
      );

      this.ws.connect();
    }
  };

  onStatusChange = (status: WebSocketStatus) => {
    this.store.connectionState = status;
  };

  onMessage = (message: ServerMessage) => {
    switch (message.type) {
      case 'RUN_STATUS':
        this.store.run.status = message.status;
        break;
      case 'SETTINGS':
        this.store.settings = message.settings;
        break;
      case 'ACTIVE_ITEM':
        this.handleSET_ACTIVE_ITEM(message.activeItem);
        break;
      case 'TEAM_STATUS':
        this.handleTEAM_STATUS(message.teams);
        break;
      case 'POINTS_UPDATED':
        this.handlePOINTS_UPDATED(message.questionId, message.answerId, message.points, message.grader);
        break;
      case 'QUESTION_GRADED':
        this.handleQUESTION_GRADED(message.questionId, message.answerIds, message.grader);
        break;
      case 'QUESTION_LOCKED':
        this.handleQUESTION_LOCKED(message.questionId, message.locked);
        break;
      case 'QUESTION_CHANGED':
        this.handleQUESTION_CHANGED(message.questionId, message.question);
        break;
    }
  };

  cleanup = () => {
    this.ws?.destroy();
  };

  // Unlocking every question or erasing every answer resets the event on the server (#26): reload what changed.
  onEventReset = () => {
    void this.loadEventData(this.store.eventId);
  };

  // Teams can answer every question again; the answers stay (#26).
  unlockAllQuestions = async (): Promise<Outcome> => {
    const result = await api(`/api/events/${this.store.eventId}/questions/unlock`, { method: 'POST' });

    return result.ok ? ({ ok: true } as const) : ({ ok: false, error: result.error } as const);
  };

  // Deletes one question's answers and grades (#96). The server tells every open page (QUESTION_CHANGED, ACTIVE_ITEM).
  clearQuestionAnswers = async (questionId: string): Promise<Outcome> => {
    const result = await api(`/api/questions/${questionId}/answers`, { method: 'DELETE' });

    return result.ok ? ({ ok: true } as const) : ({ ok: false, error: result.error } as const);
  };

  eraseAllAnswers = async (): Promise<Outcome> => {
    const result = await api(`/api/events/${this.store.eventId}/answers/reset`, { method: 'POST' });

    return result.ok ? ({ ok: true } as const) : ({ ok: false, error: result.error } as const);
  };

  updateRunStatus = async (status: 'not_started' | 'in_progress' | 'paused' | 'completed') => {
    const currentStatus = this.store.run.status;

    await this.send({ type: 'UPDATE_RUN_STATUS', status });

    if (status === 'in_progress' && currentStatus === 'not_started') {
      // Start at the first item (title)
      this.store.currentIndex = 0;

      await this.send({ type: 'SET_ACTIVE_ITEM', item: { type: 'title' } });
    } else if (status === 'completed') {
      // The server locks the question on screen and every answered question (#23).
      await this.send({ type: 'SET_ACTIVE_ITEM', item: null });
    }

    return { ok: true } as const;
  };

  // Changes some of the run's settings (#23). Every host screen gets them back (SETTINGS), this one included.
  updateSettings = async (settings: RunSettingsUpdate) => {
    return await this.send({ type: 'UPDATE_SETTINGS', settings });
  };

  next = async () => {
    if (this.store.currentIndex < this.store.items.length - 1) {
      await this.step(this.store.currentIndex + 1);
    }
  };

  previous = () => {
    if (this.store.currentIndex > 0) {
      void this.step(this.store.currentIndex - 1);
    }
  };

  // Shows item `index`; when the server refuses (the time isn't up yet, #23), the list stays where it was.
  private step = async (index: number) => {
    const from = this.store.currentIndex;

    this.store.currentIndex = index;

    const result = await this.send({ type: 'SET_ACTIVE_ITEM', item: itemRef(this.store.items[index]!) });

    if (!result.ok && this.store.currentIndex === index) {
      this.store.currentIndex = from;
    }
  };

  removeTimer = async () => {
    await this.send({ type: 'REMOVE_TIMER' });
  };

  startTimer = async () => {
    await this.send({ type: 'START_TIMER' });
  };

  // Sends a host action; when the server refuses it (or the connection is down), says why in a toast.
  private send = async (message: HostClientMessage): Promise<MessageResult> => {
    const result = (await this.ws?.sendMessage(message)) ?? NOT_CONNECTED;

    if (!result.ok) {
      toast.show({ type: 'error', message: result.error });
    }

    return result;
  };

  // Frees the team for another device; the device that held it is disconnected (#44).
  releaseTeamDevice = async (teamId: string) => {
    return await this.send({ type: 'RELEASE_TEAM_DEVICE', teamId });
  };

  // Gives the team a new join code; the old code and link stop working (#44).
  renewJoinCode = async (teamId: string) => {
    return await this.send({ type: 'RENEW_JOIN_CODE', teamId });
  };

  // Sets the team's counted time away back to 0 (#97); its page shows it too.
  resetAway = async (teamId: string) => {
    return await this.send({ type: 'RESET_AWAY', teamId });
  };

  lockQuestion = async (questionId: string, locked: boolean) => {
    await this.send({ type: 'SET_QUESTION_LOCKED', questionId, locked });
  };

  private handleSET_ACTIVE_ITEM = (activeItem: ActiveItem | null) => {
    this.store.run.activeItem = activeItem;

    if (activeItem) {
      // The server may move on by itself (auto-advance, #23): Next and Previous step from what's on screen.
      const index = this.store.items.findIndex((item) => sameItem(item, activeItem));

      if (index !== -1) {
        this.store.currentIndex = index;
      }

      if (activeItem.type === 'question' && activeItem.phase !== 'reading') {
        for (const item of this.store.items) {
          if (item.type === 'question' && item.id === activeItem.id && item.phase !== 'reading') {
            item.locked = activeItem.locked;
            item.answers = activeItem.answers;
          }
        }
      }
    }
  };

  // A question edited on the Questions page (#95): its three steps are replaced in place. One the list can't place
  // (added, moved, deleted, or left without translations) reloads the whole list.
  private handleQUESTION_CHANGED = (questionId: string, question: RunQuestion | null) => {
    const items = this.store.items;
    const first = items.findIndex((item) => item.type === 'question' && item.id === questionId);
    const current = items[first];

    if (!question || !current || current.type !== 'question' || current.number !== question.number) {
      void this.loadEventData(this.store.eventId);
      return;
    }

    for (const phase of QUESTION_PHASES) {
      const index = items.findIndex(
        (item) => item.type === 'question' && item.id === questionId && item.phase === phase
      );

      if (index !== -1) {
        items[index] = questionItem(question, phase);
      }
    }
  };

  // Updates carry only what changed (a team going offline, a new code), so merge them in.
  private handleTEAM_STATUS = (teams: (Partial<TeamStatus> & { id: string })[]) => {
    for (const team of teams) {
      const current = this.store.teams[team.id];

      if (current) {
        Object.assign(current, team);
      } else if (team.number !== undefined) {
        this.store.teams[team.id] = team as TeamStatus;
      }
    }
  };

  private handlePOINTS_UPDATED = (
    questionId: string,
    answerId: string,
    points: number | null,
    grader: Grader | null
  ) => {
    for (const item of this.store.items) {
      if (item.type !== 'question' || item.phase === 'reading' || item.id !== questionId) {
        continue;
      }

      for (const teamId in item.answers) {
        if (!Object.hasOwn(item.answers, teamId)) {
          continue;
        }

        const answer = item.answers[teamId];

        if (answer?.answerId === answerId) {
          answer.points = points;
          answer.grader = grader;

          if (item.phase === 'answer') {
            return;
          }

          break;
        }
      }
    }
  };

  // Graders recorded by Mark graded (#106), on each step of the question that holds its answers.
  private handleQUESTION_GRADED = (questionId: string, answerIds: string[], grader: Grader) => {
    for (const item of this.store.items) {
      if (item.type !== 'question' || item.phase === 'reading' || item.id !== questionId) {
        continue;
      }

      for (const answer of Object.values(item.answers)) {
        if (answer.answerId && answerIds.includes(answer.answerId)) {
          answer.grader = grader;
        }
      }
    }
  };

  private handleQUESTION_LOCKED = (questionId: string, locked: boolean) => {
    for (const item of this.store.items) {
      if (item.type !== 'question' || item.phase === 'reading' || item.id !== questionId) {
        continue;
      }

      item.locked = locked;

      if (item.phase === 'answer') {
        break;
      }
    }
  };
}

export const RunValtContext = createContext<RunValt | null>(null);

export const useRunValt = () => {
  const valt = useContext(RunValtContext);

  if (!valt) {
    throw new Error('useRunValt must be used within a RunValtContext.Provider');
  }

  return valt;
};
