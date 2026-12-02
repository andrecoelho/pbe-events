import { DEFAULT_PAUSE_MESSAGE } from '@/runSettings';
import type { RunPause } from '@/types';
import {
  NOT_CONNECTED,
  WebSocketManager,
  type MessageResult,
  type WebSocketStatus
} from '@/frontend/components/WebSocketManager';
import {
  clearAbsences,
  endOpenAbsence,
  readAbsences,
  removeUnsentAbsence,
  saveOpenAbsence,
  type OpenAbsence,
  type UnsentAbsence
} from '@/frontend/team/awayStorage';
import { serverNow } from '@/frontend/utils/serverClock';
import type { ActiveItem, AwayAbsence, ServerMessage, TeamClientMessage } from '@/types';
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
  // RELEASED when the host released this device from the team.
  errorCode?: string;
  activeItem: ActiveItem | null;
  answer: string | null;
  // Goes up when the open question's saved answer is gone (the host cleared its answers, #96), so the answer inputs
  // start empty again.
  answerResets: number;
  runStatus: 'not_started' | 'in_progress' | 'paused' | 'completed';
  // What to show while paused (#25).
  pause: RunPause;
  languages?: Record<string, { id: string; code: string; name: string }>;
  connectionState: WebSocketStatus;
  // Away detection (#97): whether it's on, its grace period (seconds), the team's counted time away (ms), and the
  // last absence that counted, shown once the page is back until dismissed.
  away: { enabled: boolean; gracePeriod: number; awayMs: number; notice: AwayAbsence | null };
}

// An open absence ends now (#97). Measured on this device's clock from when it started, since a page that just loaded
// hasn't measured its offset from the server yet.
function endAbsence(open: OpenAbsence): UnsentAbsence {
  return { startedAt: open.startedAt, endedAt: open.startedAt + Math.max(Date.now() - open.deviceStartedAt, 0) };
}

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
  // The current absence, or null while the page is here. Also kept on the device (awayStorage), with absences not
  // sent yet, so a reload or a closed tab doesn't lose them.
  private absence: OpenAbsence | null = null;
  // Absences kept on the device by an earlier page are sent once, when away detection's settings first arrive.
  private restoredAbsences = false;
  // The page went away while disconnected: that absence doesn't count, even if the connection comes back meanwhile.
  private leftWhileOffline = false;

  constructor() {
    this.store = proxy({
      activeItem: null,
      answer: null,
      answerResets: 0,
      runStatus: 'not_started',
      pause: { message: DEFAULT_PAUSE_MESSAGE, endsAt: null, pausedMs: null, replaced: false },
      connectionState: 'init',
      away: { enabled: false, gracePeriod: 0, awayMs: 0, notice: null }
    });
  }

  // The page measures each absence itself, in server time (#97), so it's counted even when sent after a reconnect.
  // A page that's closing (a reload, a search typed in its address bar, its tab closed) is leaving too: some browsers
  // don't report it hidden first.
  private watchAway = () => {
    document.addEventListener('visibilitychange', this.checkAway);

    for (const type of ['pagehide', 'pageshow', 'focus', 'blur']) {
      window.addEventListener(type, this.checkAway);
    }
  };

  private unwatchAway = () => {
    document.removeEventListener('visibilitychange', this.checkAway);

    for (const type of ['pagehide', 'pageshow', 'focus', 'blur']) {
      window.removeEventListener(type, this.checkAway);
    }
  };

  // An absence counts only if the page was connected when it went away (#97): a team whose network is down can't
  // look anything up, and is likely checking its Wi-Fi settings. Decided at that moment, which every device's page
  // sees, so it's the same everywhere: one that started connected counts whole, even if the connection then drops
  // (iOS often drops a hidden tab's, and a frozen iPad page couldn't see when); one that started offline never counts.
  checkAway = (event?: Event) => {
    const away = this.store.away.enabled && (event?.type === 'pagehide' || isPageAway());
    const teamId = this.store.team?.id;

    if (!away) {
      this.leftWhileOffline = false;
    }

    if (away && !this.absence && !this.leftWhileOffline && teamId) {
      if (this.store.connectionState !== 'connected') {
        this.leftWhileOffline = true;
        return;
      }

      this.absence = { startedAt: Math.round(serverNow()), deviceStartedAt: Date.now() };
      saveOpenAbsence(teamId, this.absence);
      // The Run page shows it at once; the absence itself is sent when it ends.
      void this.ws?.sendMessage({ type: 'AWAY_START', at: this.absence.startedAt });
    } else if (!away && this.absence && teamId) {
      const open = this.absence;

      this.absence = null;

      // Turned off while away: the absence doesn't count.
      if (this.store.away.enabled) {
        this.sendAbsence(teamId, endAbsence(open));
      } else {
        clearAbsences(teamId);
      }
    }
  };

  // Queued like answers (#50): sent once the connection is back, until the server answers. Kept on the device until
  // then.
  private sendAbsence(teamId: string, absence: UnsentAbsence) {
    endOpenAbsence(teamId, absence);

    void this.ws
      ?.sendMessage({ type: 'AWAY_END', ...absence }, { queueKey: `away:${absence.startedAt}` })
      .then(() => removeUnsentAbsence(teamId, absence.startedAt));
  }

  // What an earlier page of this team left on the device (#97): absences it couldn't send, and one still open when it
  // went away (reloaded, navigated away, closed). The team is back now unless this page is away too, in which case the
  // absence goes on.
  private restoreAbsences() {
    const teamId = this.store.team?.id;

    if (this.restoredAbsences || !teamId) {
      return;
    }

    this.restoredAbsences = true;

    if (!this.store.away.enabled) {
      clearAbsences(teamId);
      return;
    }

    const { open, unsent } = readAbsences(teamId);

    unsent.forEach((absence) => this.sendAbsence(teamId, absence));

    if (open && !this.absence) {
      if (isPageAway()) {
        this.absence = open;
        void this.ws?.sendMessage({ type: 'AWAY_START', at: open.startedAt });
      } else {
        this.sendAbsence(teamId, endAbsence(open));
      }
    }
  }

  dismissAwayNotice = () => {
    this.store.away.notice = null;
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
    this.ws?.destroy();
    this.ws = null;
  };

  onStatusChange = (status: WebSocketStatus) => {
    this.store.connectionState = status;

    // Still away after a reconnect (e.g. the page came back hidden): the Run page shows it again.
    if (status === 'connected' && this.absence) {
      void this.ws?.sendMessage({ type: 'AWAY_START', at: this.absence.startedAt });
    }

    if (status === 'error') {
      this.cleanup();
    }
  };

  onMessage = (message: ServerMessage) => {
    switch (message.type) {
      case 'CONNECTION_ERROR':
        this.cleanup();

        // This device hasn't joined a team (or its token is gone): join with the code.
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

        break;
      case 'LANGUAGES':
        this.store.languages = message.languages;
        break;
      case 'AWAY_SETTINGS':
        this.store.away.enabled = message.enabled;
        this.store.away.gracePeriod = message.gracePeriod;
        this.restoreAbsences();

        if (!message.enabled) {
          this.store.away.notice = null;
        }

        this.checkAway();
        break;
      case 'AWAY_TOTAL':
        this.store.away.awayMs = message.awayMs;

        if (message.absence && message.absence.countedMs > 0) {
          this.store.away.notice = message.absence;
        } else if (message.awayMs === 0) {
          this.store.away.notice = null;
        }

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

    return await this.ws.sendMessage(
      { type: 'SUBMIT_ANSWER', questionId: activeItem.id, answer },
      { queueKey: `answer:${activeItem.id}` }
    );
  };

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
