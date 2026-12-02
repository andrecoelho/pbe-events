import { api, type Outcome } from '@/frontend/utils/api';
import { toast } from '@/frontend/components/Toast';
import {
  NOT_CONNECTED,
  WebSocketManager,
  type MessageResult,
  type WebSocketStatus
} from '@/frontend/components/WebSocketManager';
import {
  interleave,
  itemRef,
  QUESTION_PHASES,
  questionItem,
  sameItem,
  slideItem,
  type QuestionPhase
} from '@/activeItems';
import { DEFAULT_PAUSE_MESSAGE, DEFAULT_RUN_SETTINGS, type RunSettings, type RunSettingsUpdate } from '@/runSettings';
import type {
  ActiveItem,
  Grader,
  HostClientMessage,
  RunController,
  RunPause,
  RunQuestion,
  RunSlide,
  ServerMessage
} from '@/types';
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

export type Slide = RunSlide;

interface Run {
  status: 'not_started' | 'in_progress' | 'paused' | 'completed';
  activeItem: ActiveItem | null;
  // What screens show while paused (#25).
  pause: RunPause;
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
  // The item this device is looking at, as an index into `items`. Attached, it's the live item (what the presenter
  // and teams see); detached (#24), the host browses without changing anything live. Local to this device.
  currentIndex: number;
  detached: boolean;
  // The question steps Previous and Next stop at while browsing (#24); slides always count. Kept on
  // this device.
  browseSteps: QuestionPhase[];
  languages: Record<string, { id: string; code: string; name: string }>;
  teams: Record<string, TeamStatus>;
  // One controlling host (#93): this device's id on the server (new on each connection) and the device in control,
  // null while none is. The others observe: they follow the run or browse it, and change nothing.
  hostId: string;
  controller: RunController | null;
}

// True when this device controls the run (#93).
export const isInControl = (store: Pick<RunStore, 'hostId' | 'controller'>) =>
  store.hostId !== '' && store.controller?.hostId === store.hostId;

// "Ana Silva (Chrome on Mac)": who is in control, and on what (#93).
export const describeController = (controller: RunController) =>
  controller.device ? `${controller.name} (${controller.device})` : controller.name;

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
        activeItem: null,
        pause: { message: DEFAULT_PAUSE_MESSAGE, endsAt: null, pausedMs: null, replaced: false }
      },
      settings: { ...DEFAULT_RUN_SETTINGS },
      connectionState: 'init',
      items: [],
      currentIndex: -1,
      detached: false,
      browseSteps: loadBrowseSteps(),
      languages: {},
      teams: {},
      hostId: '',
      controller: null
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
      run: Run & { settings: RunSettings };
      questions: Question[];
      slides: Slide[];
      languages: Record<string, { id: string; code: string; name: string }>;
    };

    this.store.eventId = eventId;
    this.store.eventName = response.eventName;
    this.store.run = { ...this.store.run, status: response.run.status, activeItem: response.run.activeItem };
    this.store.settings = response.run.settings;
    this.store.languages = response.languages;

    // Every item the host steps through: the slides (#25) and each question's three steps, in the event's order. The
    // server builds what's on screen from the database (#95); these are for the list and its counts.
    const items: ActiveItem[] = interleave(response.questions, response.slides).flatMap(({ question, slide }) =>
      slide ? [slideItem(slide)] : QUESTION_PHASES.map((phase) => questionItem(question!, phase))
    );

    this.store.items = items;

    const activeItem = response.run.activeItem;
    const index = activeItem ? items.findIndex((item) => sameItem(item, activeItem)) : -1;

    if (!this.store.detached || this.store.currentIndex >= items.length) {
      this.store.detached = false;
      this.store.currentIndex = index !== -1 ? index : 0;
    }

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

    // Who controls the run comes again with the next connection (HOST_CONTROL), under a new id.
    if (status !== 'connected') {
      this.store.hostId = '';
    }
  };

  // Who controls the run (#93). A device that lost control to another one is told so.
  private handleHOST_CONTROL = (hostId: string, controller: RunController | null) => {
    const wasInControl = isInControl({ hostId, controller: this.store.controller });

    this.store.hostId = hostId;
    this.store.controller = controller;

    if (wasInControl && controller && controller.hostId !== hostId) {
      toast.show({
        type: 'info',
        message: `${describeController(controller)} took control of the run. This device now observes.`
      });
    }
  };

  // Makes this device the one in control (#93); the device in control until now becomes an observer.
  takeControl = async () => {
    return await this.send({ type: 'TAKE_CONTROL' });
  };

  onMessage = (message: ServerMessage) => {
    switch (message.type) {
      case 'RUN_STATUS':
        this.store.run.status = message.status;
        break;
      case 'PAUSE':
        this.store.run.pause = message.pause;
        break;
      case 'SLIDES_CHANGED':
        // Slides were added, edited or moved (#25): the list is built again.
        void this.loadEventData(this.store.eventId);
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
      case 'HOST_CONTROL':
        this.handleHOST_CONTROL(message.hostId, message.controller);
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

    if (status === 'in_progress' && currentStatus === 'not_started' && this.store.items[0]) {
      // Start at the first item.
      this.store.currentIndex = 0;

      await this.send({ type: 'SET_ACTIVE_ITEM', item: itemRef(this.store.items[0]) });
    } else if (status === 'completed') {
      // The server locks the question on screen and every answered question (#23).
      await this.send({ type: 'SET_ACTIVE_ITEM', item: null });
    }

    return { ok: true } as const;
  };

  // The pause message's own countdown (#25), while the event is paused.
  startPauseTimer = async (seconds: number) => {
    return await this.send({ type: 'START_PAUSE_TIMER', seconds });
  };

  removePauseTimer = async () => {
    return await this.send({ type: 'REMOVE_PAUSE_TIMER' });
  };

  pausePauseTimer = async () => {
    return await this.send({ type: 'PAUSE_PAUSE_TIMER' });
  };

  resumePauseTimer = async () => {
    return await this.send({ type: 'RESUME_PAUSE_TIMER' });
  };

  // Shows the pause message instead of the pause slide on screen (#25).
  replacePauseSlide = async () => {
    return await this.send({ type: 'REPLACE_PAUSE_SLIDE' });
  };

  // Changes some of the run's settings (#23). Every host screen gets them back (SETTINGS), this one included.
  updateSettings = async (settings: RunSettingsUpdate) => {
    return await this.send({ type: 'UPDATE_SETTINGS', settings });
  };

  // The live item's index in `items`, or -1 when nothing is on screen.
  liveIndex = () => {
    const live = this.store.run.activeItem;

    return live ? this.store.items.findIndex((item) => sameItem(item, live)) : -1;
  };

  // Attached, Next and Previous move the live item one step; detached, or on a device that observes (#93), only
  // this device's view, stopping at the steps chosen in browseSteps (#24).
  next = async () => {
    await this.move(1);
  };

  previous = () => {
    void this.move(-1);
  };

  private move = async (direction: 1 | -1) => {
    const { detached, items, currentIndex, browseSteps } = this.store;
    const browsing = detached || !isInControl(this.store);
    const index = adjacentIndex(items, currentIndex, direction, browsing ? browseSteps : QUESTION_PHASES);

    if (index === -1) {
      return;
    }

    if (browsing) {
      this.view(index);
    } else {
      await this.step(index);
    }
  };

  // Turns a step on or off for browsing; at least one stays on.
  toggleBrowseStep = (phase: QuestionPhase) => {
    const steps = this.store.browseSteps;

    if (steps.includes(phase)) {
      if (steps.length > 1) {
        this.store.browseSteps = steps.filter((step) => step !== phase);
      }
    } else {
      this.store.browseSteps = QUESTION_PHASES.filter((step) => step === phase || steps.includes(step));
    }

    localStorage.setItem(BROWSE_STEPS_KEY, JSON.stringify(this.store.browseSteps));
  };

  // Looks at item `index` without changing what the presenter and teams see (#24): detaches this device. It stays
  // detached, even on the live item, until Show this or Back to live, so stepping through the live question while
  // browsing never moves the event.
  view = (index: number) => {
    if (index < 0 || index >= this.store.items.length) {
      return;
    }

    this.store.currentIndex = index;
    this.store.detached = true;
  };

  // Question `number`'s reading step; false when the event has no such question.
  goToQuestion = (number: number) => {
    const index = this.store.items.findIndex(
      (item) => item.type === 'question' && item.number === number && item.phase === 'reading'
    );

    if (index !== -1) {
      this.view(index);
    }

    return index !== -1;
  };

  // Sends the viewed item live and attaches again. The server builds it from the database: a locked question stays
  // locked, and one opened for answers starts its timer only when unlocked.
  showThis = async () => {
    // Already live: attach without sending it again (which would restart an open question's timer).
    if (this.store.currentIndex === this.liveIndex()) {
      this.store.detached = false;
      return;
    }

    const result = await this.step(this.store.currentIndex);

    if (result.ok) {
      this.store.detached = false;
    }
  };

  // Back to what the presenter and teams see, changing nothing live.
  backToLive = () => {
    const index = this.liveIndex();

    this.store.detached = false;
    this.store.currentIndex = index !== -1 ? index : 0;
  };

  // Shows item `index`; when the server refuses (the time isn't up yet, #23), the list stays where it was.
  private step = async (index: number) => {
    const from = this.store.currentIndex;

    this.store.currentIndex = index;

    const result = await this.send({ type: 'SET_ACTIVE_ITEM', item: itemRef(this.store.items[index]!) });

    if (!result.ok && this.store.currentIndex === index && !this.store.detached) {
      this.store.currentIndex = from;
    }

    return result;
  };

  removeTimer = async () => {
    await this.send({ type: 'REMOVE_TIMER' });
  };

  // The countdown only, not the run (#21).
  pauseTimer = async () => {
    await this.send({ type: 'PAUSE_TIMER' });
  };

  // Time is up now, as if it had run out (#21).
  endTimer = async () => {
    await this.send({ type: 'END_TIMER' });
  };

  resumeTimer = async () => {
    await this.send({ type: 'RESUME_TIMER' });
  };

  // At the question's full time, or at `seconds` (#21).
  startTimer = async (seconds?: number) => {
    await this.send(seconds === undefined ? { type: 'START_TIMER' } : { type: 'START_TIMER', seconds });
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
      // The server may move on by itself (auto-advance, #23): Next and Previous step from what's on screen. Detached
      // (#24), the view stays where the host is browsing until Show this or Back to live.
      const index = this.store.items.findIndex((item) => sameItem(item, activeItem));

      if (index !== -1 && !this.store.detached) {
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

const BROWSE_STEPS_KEY = 'pbe.run.browseSteps';

// Reading only, unless this device chose otherwise.
function loadBrowseSteps(): QuestionPhase[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(BROWSE_STEPS_KEY) ?? 'null');
    const steps = Array.isArray(saved) ? QUESTION_PHASES.filter((phase) => saved.includes(phase)) : [];

    return steps.length > 0 ? steps : ['reading'];
  } catch {
    return ['reading'];
  }
}

// The next item before or after `from` that's a slide or a question step in `steps`; -1 when none.
export function adjacentIndex(
  items: readonly { type: string; phase?: string }[],
  from: number,
  direction: 1 | -1,
  steps: readonly QuestionPhase[]
) {
  for (let index = from + direction; index >= 0 && index < items.length; index += direction) {
    const item = items[index]!;

    if (item.type !== 'question' || steps.includes(item.phase as QuestionPhase)) {
      return index;
    }
  }

  return -1;
}

export const RunValtContext = createContext<RunValt | null>(null);

export const useRunValt = () => {
  const valt = useContext(RunValtContext);

  if (!valt) {
    throw new Error('useRunValt must be used within a RunValtContext.Provider');
  }

  return valt;
};
