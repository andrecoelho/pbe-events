import { DEFAULT_COMPLETION_MESSAGE, DEFAULT_PAUSE_MESSAGE } from '@/runSettings';
import type { RunCompletion, RunPause } from '@/types';
import {
  NOT_CONNECTED,
  WebSocketManager,
  type MessageResult,
  type WebSocketStatus
} from '@/frontend/components/WebSocketManager';
import { serverNow } from '@/frontend/utils/serverClock';
import type { ActiveItem, ServerMessage, TeamClientMessage } from '@/types';
import { createContext, useContext } from 'react';
import { proxy } from 'valtio';

interface TeamStore {
  event?: {
    id: string;
    name: string;
  };
  team?: {
    id: string;
    name: string;
    languageId: string;
    languageCode: string | null;
  };
  errorMessage?: string;
  // TAKEN_OVER when another device has taken the team since this one joined (#110).
  errorCode?: string;
  activeItem: ActiveItem | null;
  answer: string | null;
  // Goes up when the open question's saved answer is gone (the host cleared its answers, #96), so the answer inputs
  // start empty again.
  answerResets: number;
  runStatus: 'not_started' | 'in_progress' | 'paused' | 'completed';
  // What to show while paused (#25).
  pause: RunPause;
  completion: RunCompletion;
  languages?: Record<string, { id: string; code: string; name: string; color: string }>;
  connectionState: WebSocketStatus;
  // Away detection (#97): whether it's on, its grace period (seconds), the team's counted time away (ms), and the
  // last absence that counted, shown once the page is back until dismissed.
  away: { enabled: boolean; gracePeriod: number; awayMs: number };
  // Whether the server has the team's latest answer to the open question (#110); null while there's nothing to show.
  save: SaveStatus | null;
}

// The save indicator (#110): saved (the latest answer is confirmed), saving (the latest isn't confirmed 2 s after the
// change), not saved (the question closed, or the server refused, with no answer of theirs saved), last change not
// saved (the same, with an earlier answer saved).
export type SaveStatus = 'saved' | 'saving' | 'not_saved' | 'last_change_not_saved';

// Under this long an unconfirmed answer leaves the indicator as it was, so a quick save never flickers.
const SAVING_AFTER_MS = 2000;

// Away (#97): the page's tab is hidden or its window isn't focused (closing a laptop or locking an iPad hides it).
function isPageAway() {
  return document.visibilityState === 'hidden' || !document.hasFocus();
}

// The same open question no longer has the team's saved answer: its answers were cleared (#96).
function answerCleared(previous: ActiveItem | null, next: ActiveItem | null, teamId: string) {
  return (
    previous?.type === 'question' &&
    previous.phase === 'prompt' &&
    next?.type === 'question' &&
    next.phase === 'prompt' &&
    previous.id === next.id &&
    Boolean(previous.answers[teamId]?.answerId) &&
    !next.answers[teamId]?.answerId
  );
}

export class TeamValt {
  store: TeamStore;
  private ws: WebSocketManager<TeamClientMessage> | null = null;
  // Away detection (#97): an absence is open on the server for this connection. Counted only while connected (#110):
  // the server ends it when the socket closes, so a new connection starts a new one if the page is still away.
  private awayOpen = false;
  // The save indicator's question (#110): its latest answer, the one the server last confirmed, and when it changed.
  private saving: {
    questionId: string;
    latest: string | null;
    confirmed: string | null;
    changedAt: number;
    refused: boolean;
    closed: boolean;
  } | null = null;
  private savingTimer: number | null = null;

  constructor() {
    this.store = proxy({
      activeItem: null,
      answer: null,
      answerResets: 0,
      runStatus: 'not_started',
      pause: { message: DEFAULT_PAUSE_MESSAGE, endsAt: null, pausedMs: null, replaced: false },
      completion: { message: DEFAULT_COMPLETION_MESSAGE, show: true },
      connectionState: 'init',
      away: { enabled: false, gracePeriod: 0, awayMs: 0 },
      save: null
    });
  }

  // Away detection (#97). The page's focus and visibility; a closing page (pagehide) isn't an absence (#110): its
  // socket closes, which ends any open one.
  private watchAway = () => {
    document.addEventListener('visibilitychange', this.checkAway);

    for (const type of ['pageshow', 'focus', 'blur']) {
      window.addEventListener(type, this.checkAway);
    }
  };

  private unwatchAway = () => {
    document.removeEventListener('visibilitychange', this.checkAway);

    for (const type of ['pageshow', 'focus', 'blur']) {
      window.removeEventListener(type, this.checkAway);
    }
  };

  // Away counts only while connected (#110): the page reports going away and coming back while its socket is open,
  // and the server ends an absence itself when the socket closes. Nothing is kept on the device.
  checkAway = () => {
    const away = this.store.away.enabled && isPageAway();

    if (away && !this.awayOpen && this.store.connectionState === 'connected') {
      this.awayOpen = true;
      // The Run page shows it at once.
      void this.ws?.sendMessage({ type: 'AWAY_START', at: Math.round(serverNow()) });
    } else if (!away && this.awayOpen) {
      // Sent if the socket is still open (it may be, while the browser says it's offline).
      this.awayOpen = false;
      void this.ws?.sendMessage({ type: 'AWAY_END', at: Math.round(serverNow()) });
    }
  };

  connect = () => {
    this.store.errorMessage = undefined;

    if (this.ws) {
      this.ws.connect();
    } else {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = new URL('/event-run/ws', `${protocol}//${window.location.host}`);

      // The server knows the team (and event) from the device's cookie, set when it joined with the code.
      wsUrl.search = new URLSearchParams({ role: 'team' }).toString();

      this.ws = new WebSocketManager<TeamClientMessage>(wsUrl.toString(), this.onStatusChange, this.onMessage);

      this.ws.connect();
      this.watchAway();
    }
  };

  cleanup = () => {
    this.unwatchAway();
    this.clearSavingTimer();
    this.ws?.destroy();
    this.ws = null;
  };

  onStatusChange = (status: WebSocketStatus) => {
    this.store.connectionState = status;

    // The socket is gone: the server ended any absence when it closed. Still away once connected, a new one starts.
    // (The browser's offline signal alone leaves the socket open.)
    if (
      status === 'connecting' ||
      status === 'error' ||
      status === 'disconnected' ||
      status === 'replaced' ||
      status === 'stopped'
    ) {
      this.awayOpen = false;
    }

    if (status === 'connected') {
      this.checkAway();
    }

    if (status === 'error' || status === 'disconnected' || status === 'stopped') {
      this.cleanup();
    }
  };

  onMessage = (message: ServerMessage) => {
    switch (message.type) {
      case 'CONNECTION_ERROR':
        this.cleanup();

        // This device hasn't joined a team: join with the code (the join page fills in a remembered one).
        if (message.code === 'NOT_JOINED') {
          window.location.replace('/join');
          return;
        }

        this.store.errorMessage = message.message;
        this.store.errorCode = message.code;
        break;
      case 'EVENT_INFO':
        this.store.event = message.event;
        break;
      case 'TEAM_INFO':
        this.store.team = message.team;
        break;
      case 'RUN_STATUS':
        this.store.runStatus = message.status;

        if (message.status === 'not_started') {
          this.store.activeItem = null;
        }

        break;
      case 'PAUSE':
        this.store.pause = message.pause;
        break;

      case 'COMPLETION':
        this.store.completion = message.completion;
        break;
      case 'ACTIVE_ITEM':
        if (answerCleared(this.store.activeItem, message.activeItem, this.store.team?.id ?? '')) {
          this.store.answerResets++;
        }

        this.store.activeItem = message.activeItem;
        this.store.answer = null;

        if (message.activeItem?.type === 'question' && message.activeItem.phase === 'prompt') {
          const savedAnswer = message.activeItem.answers[this.store.team?.id ?? ''];

          if (savedAnswer) {
            this.store.answer = savedAnswer.answerText;
          }
        }

        this.trackSavedAnswer(message.activeItem);
        break;
      case 'LANGUAGES':
        this.store.languages = message.languages;
        break;
      case 'AWAY_SETTINGS':
        this.store.away.enabled = message.enabled;
        this.store.away.gracePeriod = message.gracePeriod;
        this.checkAway();
        break;
      case 'AWAY_TOTAL':
        this.store.away.awayMs = message.awayMs;
        break;
    }
  };

  // Answers wait and are resent if the connection drops (#50); only the latest is kept. They name their
  // question, so one sent late can't land on the next question.
  submitAnswer = async (answer: string | boolean): Promise<MessageResult> => {
    const activeItem = this.store.activeItem;

    if (!this.ws || activeItem?.type !== 'question') {
      return NOT_CONNECTED;
    }

    const value = String(answer);

    this.answerChanged(activeItem.id, value);

    const result = await this.ws.sendMessage(
      { type: 'SUBMIT_ANSWER', questionId: activeItem.id, answer },
      { queueKey: `answer:${activeItem.id}` }
    );

    this.answerResult(activeItem.id, value, result);

    return result;
  };

  // The save indicator (#110) ----------------------------------------------------------------------------------------

  // The server's view of the team's answer, from ACTIVE_ITEM (on every change, every few seconds while the timer runs,
  // and after a reconnect).
  private trackSavedAnswer(activeItem: ActiveItem | null) {
    const teamId = this.store.team?.id ?? '';
    const open = activeItem?.type === 'question' && activeItem.phase === 'prompt' ? activeItem : null;
    const saving = this.saving;

    if (open && saving?.questionId !== open.id) {
      // A question opened: what the server has is saved.
      const saved = open.answers[teamId]?.answerText ?? null;

      this.saving = {
        questionId: open.id,
        latest: saved,
        confirmed: saved,
        changedAt: 0,
        refused: false,
        closed: false
      };
    } else if (open && saving) {
      // The same question, open again or still. Nothing waiting: the server's answer is the saved one (it may have
      // been cleared, #96).
      saving.closed = false;

      if (saving.latest === saving.confirmed) {
        const saved = open.answers[teamId]?.answerText ?? null;

        saving.latest = saved;
        saving.confirmed = saved;
      }
    } else if (!open && saving) {
      // The question closed (or another item is on screen): whatever wasn't confirmed by now isn't saved.
      saving.closed = true;
    }

    this.updateSaveStatus();
  }

  private answerChanged(questionId: string, value: string) {
    if (this.saving?.questionId !== questionId) {
      this.saving = { questionId, latest: null, confirmed: null, changedAt: 0, refused: false, closed: false };
    }

    this.saving.latest = value;
    this.saving.changedAt = Date.now();
    this.saving.refused = false;
    this.clearSavingTimer();
    this.savingTimer = window.setTimeout(this.updateSaveStatus, SAVING_AFTER_MS);
    this.updateSaveStatus();
  }

  // Every caller of a queued answer gets the newest one's result, oldest first, so the newest is confirmed last.
  private answerResult(questionId: string, value: string, result: MessageResult) {
    if (this.saving?.questionId !== questionId) {
      return;
    }

    if (result.ok) {
      this.saving.confirmed = value;
    } else if (result !== NOT_CONNECTED) {
      this.saving.refused = true;
    }

    this.updateSaveStatus();
  }

  private updateSaveStatus = () => {
    const saving = this.saving;

    if (!saving || saving.latest === null) {
      this.store.save = null;
      return;
    }

    if (saving.latest === saving.confirmed) {
      // Saved; once the question is closed there's nothing to show.
      this.store.save = saving.closed ? null : 'saved';
    } else if (saving.closed || saving.refused) {
      this.store.save = saving.confirmed === null ? 'not_saved' : 'last_change_not_saved';
    } else if (Date.now() - saving.changedAt >= SAVING_AFTER_MS) {
      this.store.save = 'saving';
    }
    // Under 2 s it stays as it was.
  };

  private clearSavingTimer() {
    if (this.savingTimer) {
      clearTimeout(this.savingTimer);
      this.savingTimer = null;
    }
  }

  submitChallenge = async (challenged: boolean): Promise<MessageResult> => {
    const activeItem = this.store.activeItem;

    if (!this.ws || activeItem?.type !== 'question') {
      return NOT_CONNECTED;
    }

    return await this.ws.sendMessage({
      type: 'SUBMIT_CHALLENGE',
      questionId: activeItem.id,
      challenged
    });
  };
}

export const TeamValtContext = createContext<TeamValt | null>(null);

export const useTeamValt = () => {
  const valt = useContext(TeamValtContext);

  if (!valt) {
    throw new Error('useTeamValt must be used within a TeamValtContext.Provider');
  }

  return valt;
};
