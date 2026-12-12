import { autoGrade } from '@/autoGrade';
import type { Session } from '@/server/types';
import { textServerError } from '@/server/utils/responses';
import type { RunSettings, RunSettingsUpdate } from '@/runSettings';
import type {
  AbsenceItem,
  ActiveItem,
  ActiveItemRef,
  AckMessage,
  RunStatus,
  ServerMessage,
  TeamConnectionStatus,
  TeamOfflineReason,
  TeamStatusUpdate
} from '@/types';
import { buildActiveItem, nextItemRef, rebuildActiveItem } from '@/server/services/activeItem';
import { getQuestionsWithAnswers, saveAnswer, setAnswerChallenged, setAnswerPoints } from '@/server/services/answers';
import { eventExists } from '@/server/services/events';
import { getLanguagesByCode, type Language } from '@/server/services/languages';
import { ALL_ROLES, getEventForRoles, MANAGER_ROLES } from '@/server/services/permissions';
import { getTranslation, setQuestionLocked } from '@/server/services/questions';
import {
  getPresenterCode,
  getRun,
  lockAnsweredQuestions,
  PRESENTER_CODE_COOKIE,
  renewPresenterCode,
  saveActiveItem,
  NO_PAUSE,
  savePause,
  saveRunSettings,
  setRunStatus,
  type StoredPause
} from '@/server/services/runs';
import { itemRef } from '@/activeItems';
import { listSlides } from '@/server/services/slides';
import {
  getTeam,
  getTeamByDeviceToken,
  listTeams,
  renewJoinCode,
  TEAM_TOKEN_COOKIE,
  type Team
} from '@/server/services/teams';
import { getAwayTotal, getAwayTotals, recordAbsence, resetAway, resetTeamAway } from '@/server/services/away';
import { logAdminAction, logAwayReset } from '@/server/services/audit';
import { getCookie } from '@/server/utils/cookies';
import { describeDevice } from '@/server/utils/device';
import { getUserName } from '@/server/services/users';
import { getLiveSessionIds, onSessionEnded } from '@/server/session';
import {
  EVENT_DISCONNECTED_CLOSE_CODE,
  EVENT_RESET_CLOSE_CODE,
  MAX_PAUSE_SECONDS,
  SESSION_ENDED_CLOSE_CODE,
  TEAM_DISCONNECTED_CLOSE_CODE,
  TEAM_REPLACED_CLOSE_CODE
} from '@/types';
import {
  HostMessage,
  JudgeMessage,
  MAX_MESSAGE_BYTES,
  parseMessage,
  PresenterMessage,
  TeamMessage
} from '@/server/webSocketMessages';
import type { ServerWebSocket } from 'bun';
import type { z } from 'zod';

export type TeamWebsocketData = {
  role: 'team';
  eventId: string;
  id: string;
  name: string;
  number: number;
  languageId: string;
  languageCode: string;
  // Set when the host disconnected this device (#110), so the team shows as disconnected by the host.
  disconnected?: boolean;
  // The last time the server heard from the device (a message or a pong; server time, ms). A silent drop is noticed
  // only at the idle timeout, so an absence ends here rather than then (#110).
  lastHeardAt?: number;
};

export type HostWebsocketData = {
  role: 'host';
  session: Session;
  eventId: string;
  // This host device (#93: one controls the run, the others observe), its user's name and what it is.
  hostId: string;
  name: string;
  device: string;
};

export type JudgeWebsocketData = {
  role: 'judge';
  session: Session;
  eventId: string;
  wsId: string;
};

// Opened by a signed-in owner or admin, or with the event's presenter code (#117, no session).
export type PresenterWebsocketData = {
  role: 'presenter';
  session: Session | null;
  eventId: string;
  // What it runs on, e.g. "Chrome on Mac", so the Connections page can tell presenter screens apart.
  device: string;
};

// The Results screen (#27): told when scores may have changed, so it reloads them.
export type ResultsWebsocketData = {
  role: 'results';
  session: Session;
  eventId: string;
};

export type ErrorWebsocketData = {
  role: 'error';
  message: string;
  // NOT_JOINED: a team socket from a device that hasn't joined a team. TAKEN_OVER: it had, but another device has
  // taken the team since (#110).
  code?: 'NOT_JOINED' | 'TAKEN_OVER';
};

type SignedInWebsocketData =
  | HostWebsocketData
  | JudgeWebsocketData
  | (PresenterWebsocketData & { session: Session })
  | ResultsWebsocketData;

// How often signed-in sockets are checked for sessions that expired or were deleted.
const SESSION_CHECK_MS = 60_000;

// Set on every socket once it opens, for the admin page's live connections (#56). Server time (ms).
type SocketTimes = {
  connectedAt?: number;
  // The last message other than a PING (pages ping every few seconds to keep the socket open).
  lastMessageAt?: number;
};

export type WebsocketData = (
  | HostWebsocketData
  | PresenterWebsocketData
  | ResultsWebsocketData
  | TeamWebsocketData
  | JudgeWebsocketData
  | ErrorWebsocketData
) &
  SocketTimes;

// One open socket, as the admin page lists it (#56). The route adds the user's name.
export type LiveSocket = {
  role: Exclude<WebsocketData['role'], 'error'>;
  userId: string | null;
  team: { id: string; name: string; number: number } | null;
  // Hosts' and presenters' devices; null for the others.
  device: string | null;
  connectedAt: number;
  lastMessageAt: number | null;
};

export type LiveEventState = {
  eventId: string;
  eventName: string;
  runStatus: RunStatus;
  activeItem: ActiveItem | null;
  sockets: LiveSocket[];
};

// What a message's ACK carries: whether it worked, and if not, why (shown to the person).
export type MessageResult = { ok: true } | { ok: false; error: string };

const refused = (error: string): MessageResult => ({ ok: false, error });

// Every message the server sends goes through here, so it must be one of the shared types (#55).
const encode = (message: ServerMessage | AckMessage) => JSON.stringify(message);

type PromptItem = Extract<ActiveItem, { type: 'question'; phase: 'prompt' }>;

// The close code a browser sends when its page goes away: closed, reloaded or navigated elsewhere.
const GOING_AWAY_CLOSE_CODE = 1001;

// While a question's timer runs, its state is re-sent this often, in case a page missed a message (#47).
const RESEND_MS = 5000;

export interface EventConnection {
  eventId: string;
  // The event's messages, handled one at a time (see handleMessage).
  queue: Promise<void>;
  eventName: string;
  teams: Map<string, ServerWebSocket<TeamWebsocketData>>;
  run: Run;
  activeItem: ActiveItem | null;
  languages: Record<string, Language>;
  // The running question's timer (#47): fires once its time and grace period are up. While it runs, the state
  // is also re-sent every few seconds (resendTimer) as a safety net.
  timeUpTimer?: NodeJS.Timeout;
  resendTimer?: NodeJS.Timeout;
  // Away detection (#97): the connected teams whose page is away, and since when (server time, ms).
  awaySince: Map<string, number>;
  // What was on screen when each of those absences started (#108), for the team's log.
  awayItems: Map<string, AbsenceItem | null>;
  // Host devices by hostId, and the one in control of the run (#93), null while none is.
  hosts: Map<string, ServerWebSocket<HostWebsocketData>>;
  controllerId: string | null;
}

export interface Run {
  status: RunStatus;
  // The run's settings (#23). They apply when a question opens: a running question keeps its timer and grace period.
  settings: RunSettings;
  // While it's paused (#25): the pause message's countdown and whether the pause slide on screen was replaced by it.
  pause: StoredPause;
}

export class WebSocketServer {
  private eventConnections: Map<string, EventConnection>;
  private pendingSetups = new Map<string, Promise<EventConnection | null>>();
  // When each team was last connected, by event then team id (#48). Kept apart from the event's live state,
  // which is dropped when nobody is connected.
  private teamLastSeen = new Map<string, Map<string, number>>();
  // Why each offline team (`eventId:teamId`) went offline (#110), until it's back. In memory only: after a restart
  // a team that hasn't come back is offline with no reason.
  private teamOfflineReasons = new Map<string, TeamOfflineReason>();
  private server: Bun.Server<WebsocketData> | null = null;
  // Host, judge and presenter sockets by session id, so they can be closed when the session ends.
  private sessionSockets = new Map<string, Set<ServerWebSocket<SignedInWebsocketData>>>();
  // Every open socket by event id, for the admin page (#56).
  private eventSockets = new Map<string, Set<ServerWebSocket<WebsocketData>>>();

  constructor() {
    this.eventConnections = new Map();
  }

  setServer(server: Bun.Server<WebsocketData>) {
    this.server = server;

    onSessionEnded(this.closeSession);
    setInterval(this.closeEndedSessions, SESSION_CHECK_MS).unref();
  }

  private isSignedInWebSocket(ws: ServerWebSocket<WebsocketData>): ws is ServerWebSocket<SignedInWebsocketData> {
    const { role } = ws.data;

    return role === 'presenter' ? ws.data.session !== null : role === 'host' || role === 'judge' || role === 'results';
  }

  private trackSession(ws: ServerWebSocket<SignedInWebsocketData>) {
    const sessionId = ws.data.session.id;
    const sockets = this.sessionSockets.get(sessionId) ?? new Set();

    sockets.add(ws);
    this.sessionSockets.set(sessionId, sockets);
  }

  private untrackSession(ws: ServerWebSocket<SignedInWebsocketData>) {
    const sessionId = ws.data.session.id;
    const sockets = this.sessionSockets.get(sessionId);

    sockets?.delete(ws);

    if (sockets?.size === 0) {
      this.sessionSockets.delete(sessionId);
    }
  }

  // Closes the session's sockets; clients take the close code as a sign-out and don't reconnect.
  closeSession = (sessionId: string) => {
    const sockets = this.sessionSockets.get(sessionId);

    if (!sockets) {
      return;
    }

    console.log('Closing sockets of ended session', sessionId);
    this.sessionSockets.delete(sessionId);
    sockets.forEach((ws) => ws.close(SESSION_ENDED_CLOSE_CODE, 'Session ended'));
  };

  private closeEndedSessions = async () => {
    try {
      const live = await getLiveSessionIds([...this.sessionSockets.keys()]);

      for (const sessionId of this.sessionSockets.keys()) {
        if (!live.has(sessionId)) {
          this.closeSession(sessionId);
        }
      }
    } catch (error) {
      console.error('Checking WebSocket sessions failed', error);
    }
  };

  createHandlers() {
    return {
      data: {} as WebsocketData,
      open: this.handleOpen,
      close: this.handleClose,
      message: this.handleMessage,
      // Bun pings a quiet socket and closes it when no pong comes: a silent drop is noticed after 12–16 s.
      pong: this.handlePong,
      idleTimeout: 10,
      maxPayloadLength: MAX_MESSAGE_BYTES
    };
  }

  private isTeamWebSocket(ws: ServerWebSocket<WebsocketData>): ws is ServerWebSocket<TeamWebsocketData> {
    return ws.data.role === 'team';
  }

  private isHostWebSocket(ws: ServerWebSocket<WebsocketData>): ws is ServerWebSocket<HostWebsocketData> {
    return ws.data.role === 'host';
  }

  private isJudgeWebSocket(ws: ServerWebSocket<WebsocketData>): ws is ServerWebSocket<JudgeWebsocketData> {
    return ws.data.role === 'judge';
  }

  private isPresenterWebSocket(ws: ServerWebSocket<WebsocketData>): ws is ServerWebSocket<PresenterWebsocketData> {
    return ws.data.role === 'presenter';
  }

  async upgradeWebSocket(req: Request, session: Session | null): Promise<Response | undefined> {
    const url = new URL(req.url);
    const role = url.searchParams.get('role');

    // An error socket only tells the client why (CONNECTION_ERROR) when it opens.
    const refuse = (message: string, code?: 'NOT_JOINED' | 'TAKEN_OVER') => {
      this.server?.upgrade(req, { data: { role: 'error', message, code } });
      return undefined;
    };

    if (!role) {
      return refuse('Missing role in URL');
    }

    if (role !== 'host' && role !== 'team' && role !== 'presenter' && role !== 'judge' && role !== 'results') {
      return refuse('Invalid URL role');
    }

    // A team is identified by its device's token (from joining with the team's code, #44), which also
    // gives the event; the other roles name the event and sign in.
    let team: Team | null = null;
    let eventId: string | null;

    if (role === 'team') {
      const token = getCookie(req, TEAM_TOKEN_COOKIE);
      team = token ? await getTeamByDeviceToken(token) : null;

      if (!team) {
        // A token that no team holds any more: another device took the team (#110).
        return token
          ? refuse('Your team was opened on another device.', 'TAKEN_OVER')
          : refuse('This device hasn’t joined a team. Join with your team’s code.', 'NOT_JOINED');
      }

      eventId = team.event_id;
    } else {
      eventId = url.searchParams.get('eventId');

      if (!eventId) {
        return refuse('Missing eventId in URL');
      }

      if (!(await eventExists(eventId))) {
        return refuse('Event not found');
      }
    }

    if (!(await this.getEventConnection(eventId))) {
      // Every event gets its run when it's created or copied, so this is damaged data.
      return refuse('This event is missing its run record, so it can’t be run. Ask an administrator to check it.');
    }

    if (role === 'host') {
      if (!session) {
        return refuse('Unauthorized');
      }

      if (!(await getEventForRoles(eventId, session.user_id, MANAGER_ROLES))) {
        return refuse('Host permission denied');
      }

      const host = {
        hostId: Bun.randomUUIDv7(),
        name: await getUserName(session.user_id),
        device: describeDevice(req.headers.get('user-agent'))
      };

      if (this.server?.upgrade(req, { data: { role: 'host', session, eventId, ...host } })) {
        return;
      }
    } else if (role === 'judge') {
      if (!session) {
        return refuse('Unauthorized');
      }

      if (!(await getEventForRoles(eventId, session.user_id, ALL_ROLES))) {
        return refuse('Judge permission denied');
      }

      if (this.server?.upgrade(req, { data: { role: 'judge', session, eventId, wsId: Bun.randomUUIDv7() } })) {
        return;
      }
    } else if (role === 'presenter') {
      // An owner or admin signed in, else a device that joined with the event's current presenter code (#117).
      const isManager = !!session && !!(await getEventForRoles(eventId, session.user_id, MANAGER_ROLES));
      const code = getCookie(req, PRESENTER_CODE_COOKIE);

      if (!isManager && !(code && code === (await getPresenterCode(eventId)))) {
        return refuse(session || code ? 'Presenter permission denied' : 'Unauthorized');
      }

      const data = {
        role: 'presenter' as const,
        session: isManager ? session : null,
        eventId,
        device: describeDevice(req.headers.get('user-agent'))
      };

      if (this.server?.upgrade(req, { data })) {
        return;
      }
    } else if (role === 'results') {
      if (!session) {
        return refuse('Unauthorized');
      }

      // The same people who can open the results (GET /api/events/:id/results).
      if (!(await getEventForRoles(eventId, session.user_id, MANAGER_ROLES))) {
        return refuse('Results permission denied');
      }

      if (this.server?.upgrade(req, { data: { role: 'results', session, eventId } })) {
        return;
      }
    } else if (team) {
      // Only the device holding the token gets here, so an open socket for the team is this device's own
      // (a reload or a dropped connection): the new one replaces it.
      this.eventConnections
        .get(eventId)
        ?.teams.get(team.id)
        ?.close(TEAM_REPLACED_CLOSE_CODE, 'The team was opened in another tab');

      if (
        this.server?.upgrade(req, {
          data: {
            role: 'team',
            eventId,
            id: team.id,
            name: team.name,
            number: team.number,
            languageId: team.language_id,
            languageCode: team.language_code ?? ''
          }
        })
      ) {
        return;
      }
    }

    console.error('WebSocket upgrade failed', url.pathname, role);
    this.cleanUpEventConnection(eventId);
    return textServerError('WebSocket upgrade failed');
  }

  // The events open in memory and their sockets, for the admin page (#56).
  liveEvents(): LiveEventState[] {
    return [...this.eventConnections.values()].map(this.liveState);
  }

  // One event's, or null when it isn't open in memory.
  liveEvent(eventId: string): LiveEventState | null {
    const connection = this.eventConnections.get(eventId);

    return connection ? this.liveState(connection) : null;
  }

  private liveState = (connection: EventConnection): LiveEventState => ({
    eventId: connection.eventId,
    eventName: connection.eventName,
    runStatus: connection.run.status,
    activeItem: connection.activeItem,
    sockets: [...(this.eventSockets.get(connection.eventId) ?? [])].flatMap((ws): LiveSocket[] => {
      const { data } = ws;

      if (data.role === 'error') {
        return [];
      }

      return [
        {
          role: data.role,
          userId: data.role === 'team' ? null : (data.session?.user_id ?? null),
          team: data.role === 'team' ? { id: data.id, name: data.name, number: data.number } : null,
          device: data.role === 'host' || data.role === 'presenter' ? data.device || null : null,
          connectedAt: data.connectedAt ?? Date.now(),
          lastMessageAt: data.lastMessageAt ?? null
        }
      ];
    })
  });

  // Called when a new WebSocket connection is opened
  private handleOpen = async (ws: ServerWebSocket<WebsocketData>) => {
    const { role } = ws.data;

    if (role === 'error') {
      ws.send(encode({ type: 'CONNECTION_ERROR', message: ws.data.message, code: ws.data.code }));
      return;
    }

    const { eventId } = ws.data as Exclude<WebsocketData, ErrorWebsocketData>;

    // A socket this one replaced (the same team device reconnecting) may have cleaned the connection up.
    const connection = await this.getEventConnection(eventId);

    if (!connection) {
      console.error('No event connection found for eventId', eventId, ws.data);
      ws.close();
      return;
    }

    const now = Date.now();

    ws.data.connectedAt = now;

    if (this.isTeamWebSocket(ws)) {
      ws.data.lastHeardAt = now;
    }

    const sockets = this.eventSockets.get(eventId) ?? new Set();

    sockets.add(ws);
    this.eventSockets.set(eventId, sockets);

    if (this.isSignedInWebSocket(ws)) {
      this.trackSession(ws);
    }

    if (this.isHostWebSocket(ws)) {
      ws.subscribe(`${eventId}:hosts`);
      this.hostConnected(connection, ws);
      this.sendTeamStatuses(ws, connection);
      this.sendSettings(ws, connection);
      ws.send(this.encodePause(connection));
      ws.send(this.encodeCompletion(connection));
      this.sendActiveItem(ws, connection);
      console.log('Host connected for event', eventId);

      if (connection.teams.size > 0) {
        console.log(
          '    Teams:\n',
          Array.from(connection.teams)
            .map(([id, teamWs]) => `\t${id}: ${teamWs.data.name}`)
            .join('\n')
        );
      }
    } else if (this.isJudgeWebSocket(ws)) {
      ws.subscribe(`${eventId}:judges`);
      this.sendLanguages(ws, connection);
      this.sendRunStatus(ws, connection);
      this.sendActiveItem(ws, connection);
      console.log('Judge connected for event', eventId);
    } else if (this.isPresenterWebSocket(ws)) {
      this.sendLanguages(ws, connection);
      this.sendRunStatus(ws, connection);
      this.sendActiveItem(ws, connection);
      ws.subscribe(`${eventId}:presenters`);
      console.log('Presenter connected for event', eventId);
    } else if (ws.data.role === 'results') {
      ws.subscribe(`${eventId}:results`);
    } else if (this.isTeamWebSocket(ws)) {
      const { id } = ws.data;

      // Get team details including language
      const team = await getTeam(eventId, id);

      if (team) {
        connection.teams.set(id, ws);
        this.markTeamSeen(eventId, id);
        this.teamOfflineReasons.delete(`${eventId}:${id}`);

        ws.data.languageId = team.language_id;
        ws.data.languageCode = team.language_code ?? '';

        ws.send(encode({ type: 'EVENT_INFO', event: { id: eventId, name: connection.eventName } }));

        ws.send(
          encode({
            type: 'TEAM_INFO',
            team: { id, name: team.name, languageId: ws.data.languageId, languageCode: team.language_code }
          })
        );

        ws.subscribe(`${eventId}:teams`);
        ws.subscribe(`${eventId}:team:${id}`);

        this.sendLanguages(ws, connection);
        this.sendRunStatus(ws, connection);
        this.sendActiveItem(ws, connection);
        this.sendAwaySettings(ws, connection);
        ws.send(encode({ type: 'AWAY_TOTAL', awayMs: await getAwayTotal(id) }));

        // Closed while this was being set up: it's offline, and the close has said so (with the reason).
        if (connection.teams.get(id) !== ws) {
          return;
        }

        this.server?.publish(
          `${eventId}:hosts`,
          encode({ type: 'TEAM_STATUS', teams: [this.teamStatus(connection, team)] })
        );

        console.log(`Team ${team.number} connected for event`, eventId, id);
      } else {
        ws.close();
        console.error('Team not found during WebSocket open for event', eventId, id);
      }
    }
  };

  // Called when a WebSocket connection is closed
  private handleClose = async (ws: ServerWebSocket<WebsocketData>, code?: number) => {
    const { role } = ws.data;

    if (role === 'error') {
      return;
    }

    if (this.isSignedInWebSocket(ws)) {
      this.untrackSession(ws);
    }

    const { eventId } = ws.data;

    if (!eventId) {
      return;
    }

    const sockets = this.eventSockets.get(eventId);

    sockets?.delete(ws);

    if (sockets?.size === 0) {
      this.eventSockets.delete(eventId);
    }

    const connection = this.eventConnections.get(eventId);

    if (!connection) {
      return;
    }

    if (this.isHostWebSocket(ws)) {
      this.hostDisconnected(connection, ws);
    }

    // A socket the same device replaced (a reload) closes after its replacement took over: leave that alone.
    if (this.isTeamWebSocket(ws)) {
      if (connection.teams.get(ws.data.id) === ws) {
        this.teamDisconnected(connection, ws, code);
      }
    }

    this.cleanUpEventConnection(eventId);
  };

  // The team's socket closed (#110): it's offline, with the reason. `code`: how it closed; 1001 means its page went
  // away (closed, reloaded, navigated). An absence still open ends now (or, for a dropped connection, at the last
  // time the server heard from the device).
  private teamDisconnected(connection: EventConnection, ws: ServerWebSocket<TeamWebsocketData>, code?: number) {
    const { eventId } = connection;
    const { id, number } = ws.data;
    const reason: TeamOfflineReason = ws.data.disconnected
      ? 'disconnected'
      : code === GOING_AWAY_CLOSE_CODE
        ? 'left_page'
        : 'dropped';

    connection.teams.delete(id);
    this.markTeamSeen(eventId, id);
    this.teamOfflineReasons.set(`${eventId}:${id}`, reason);

    const awaySince = connection.awaySince.get(id);

    if (awaySince !== undefined) {
      const endedAt = reason === 'dropped' ? (ws.data.lastHeardAt ?? Date.now()) : Date.now();

      connection.awaySince.delete(id);
      connection.queue = connection.queue.then(() =>
        this.endAbsence(connection, id, awaySince, endedAt).catch((error) =>
          console.error('Ending an absence failed for team', id, error)
        )
      );
    }

    this.publishTeamConnection(eventId, id, number, 'offline');

    console.log(`Team ${number} disconnected for event`, eventId, id, `(close code ${code ?? 'none'}, ${reason})`);
  }

  // A pong from a page (Bun pings quiet sockets): the device is still there.
  private handlePong = (ws: ServerWebSocket<WebsocketData>) => {
    if (this.isTeamWebSocket(ws)) {
      ws.data.lastHeardAt = Date.now();
    }
  };

  // Called when a WebSocket message is received
  // Called when a WebSocket message is received. An event's messages are handled one at a time, in the order
  // they arrive, so back-to-back messages (e.g. a run status then a grace period) can't overtake each other.
  private handleMessage = (ws: ServerWebSocket<WebsocketData>, message: string | Buffer) => {
    if (ws.data.role === 'error') {
      return;
    }

    const connection = this.eventConnections.get(ws.data.eventId);

    if (!connection) {
      return;
    }

    if (this.isTeamWebSocket(ws)) {
      ws.data.lastHeardAt = Date.now();
    }

    connection.queue = connection.queue.then(() => this.processMessage(ws, connection, message));
  };

  // Handles one message, then ACKs it with the result: { ok: true } once its writes are done, or { ok: false,
  // error } saying why nothing changed.
  private async processMessage(ws: ServerWebSocket<WebsocketData>, connection: EventConnection, raw: string | Buffer) {
    const msg = this.isTeamWebSocket(ws)
      ? this.parse(ws, TeamMessage, raw)
      : this.isHostWebSocket(ws)
        ? this.parse(ws, HostMessage, raw)
        : this.isJudgeWebSocket(ws)
          ? this.parse(ws, JudgeMessage, raw)
          : this.parse(ws, PresenterMessage, raw);

    if (!msg) {
      return;
    }

    if (msg.type !== 'PING') {
      ws.data.lastMessageAt = Date.now();
    }

    let result: MessageResult | void;

    try {
      result = await this.dispatch(ws, connection, msg);
    } catch (error) {
      console.error(`WebSocket ${ws.data.role} ${msg.type} failed for event`, connection.eventId, error);
      result = refused('Something went wrong on the server. Try again.');
    }

    this.sendAck(ws, msg['__ACK__'], result ?? { ok: true });
  }

  private async dispatch(
    ws: ServerWebSocket<WebsocketData>,
    connection: EventConnection,
    msg: z.infer<typeof TeamMessage | typeof HostMessage | typeof JudgeMessage | typeof PresenterMessage>
  ): Promise<MessageResult | void> {
    if (msg.type === 'PING') {
      return;
    }

    if (this.isTeamWebSocket(ws)) {
      switch (msg.type) {
        case 'SUBMIT_ANSWER':
          return await this.handleSUBMIT_ANSWER(ws, connection, msg.answer, msg.questionId);
        case 'SUBMIT_CHALLENGE':
          return await this.handleSUBMIT_CHALLENGE(ws, connection, msg.questionId, msg.challenged);
        case 'AWAY_START':
          return this.handleAWAY_START(ws, connection, msg.at);
        case 'AWAY_END':
          return await this.handleAWAY_END(ws, connection, msg.at);
      }
    } else if (this.isHostWebSocket(ws)) {
      if (msg.type === 'TAKE_CONTROL') {
        return this.handleTAKE_CONTROL(connection, ws);
      }

      // Only the host device in control changes the run (#93); the others observe.
      if (connection.controllerId !== ws.data.hostId) {
        return refused('Another device is in control of the run. Take control to run it from this one.');
      }

      switch (msg.type) {
        case 'UPDATE_RUN_STATUS':
          return await this.handleUPDATE_RUN_STATUS(connection, msg.status, ws.data);
        case 'UPDATE_SETTINGS':
          return await this.handleUPDATE_SETTINGS(connection, msg.settings);
        case 'SET_ACTIVE_ITEM':
          return await this.handleSET_ACTIVE_ITEM(connection, msg.item);
        case 'SET_QUESTION_LOCKED':
          return await this.handleSET_QUESTION_LOCKED(connection, msg.questionId, msg.locked);
        case 'START_TIMER':
          return await this.handleSTART_TIMER(connection, msg.seconds);
        case 'REMOVE_TIMER':
          return await this.handleREMOVE_TIMER(connection);
        case 'PAUSE_TIMER':
          return await this.handlePAUSE_TIMER(connection);
        case 'END_TIMER':
          return await this.handleEND_TIMER(connection);
        case 'RESUME_TIMER':
          return await this.handleRESUME_TIMER(connection);
        case 'START_PAUSE_TIMER':
          return await this.handleSTART_PAUSE_TIMER(connection, msg.seconds);
        case 'REMOVE_PAUSE_TIMER':
          return await this.handleREMOVE_PAUSE_TIMER(connection);
        case 'PAUSE_PAUSE_TIMER':
          return await this.handlePAUSE_PAUSE_TIMER(connection);
        case 'RESUME_PAUSE_TIMER':
          return await this.handleRESUME_PAUSE_TIMER(connection);
        case 'REPLACE_PAUSE_SLIDE':
          return await this.handleREPLACE_PAUSE_SLIDE(connection);
        case 'DISCONNECT_TEAM':
          return await this.handleDISCONNECT_TEAM(connection, msg.teamId);
        case 'RENEW_JOIN_CODE':
          return await this.handleRENEW_JOIN_CODE(connection, msg.teamId);
        case 'RESET_AWAY':
          return await this.handleRESET_AWAY(connection, msg.teamId, ws.data);
      }
    } else if (this.isJudgeWebSocket(ws)) {
      switch (msg.type) {
        case 'UPDATE_POINTS':
          return await this.handleUPDATE_POINTS(ws, connection, msg.answerId, msg.points);
        case 'LOCK_QUESTION':
          return await this.handleLOCK_QUESTION(connection, msg.questionId);
      }
    }
  }

  private sendAck(ws: ServerWebSocket<WebsocketData>, ackId: string | undefined, result: MessageResult) {
    if (ackId !== undefined) {
      // serverTime lets pages measure their offset from the server clock (#47).
      ws.send(encode({ type: 'ACK', id: ackId, serverTime: Date.now(), ...result }));
    }
  }

  // Parses a frame with the role's schema. An invalid one gets an INVALID_MESSAGE error (and its ACK, so the
  // client doesn't take it for a lost connection) and returns null.
  private parse<T extends z.ZodType>(ws: ServerWebSocket<WebsocketData>, schema: T, raw: string | Buffer) {
    const result = parseMessage(schema, raw);

    if (result.ok) {
      return result.message;
    }

    console.warn(`Invalid WebSocket message from ${ws.data.role}:`, result.error);
    ws.send(encode({ type: 'ERROR', code: 'INVALID_MESSAGE', message: result.error }));
    this.sendAck(ws, result.ack, refused(result.error));

    return null;
  }

  private cleanUpEventConnection(eventId: string): void {
    const connection = this.eventConnections.get(eventId);
    const hostCount = this.server?.subscriberCount(`${eventId}:hosts`);
    const presenterCount = this.server?.subscriberCount(`${eventId}:presenters`);
    const judgeCount = this.server?.subscriberCount(`${eventId}:judges`);
    const teamCount = this.server?.subscriberCount(`${eventId}:teams`);
    const resultsCount = this.server?.subscriberCount(`${eventId}:results`);

    if (
      connection &&
      hostCount === 0 &&
      presenterCount === 0 &&
      judgeCount === 0 &&
      teamCount === 0 &&
      resultsCount === 0
    ) {
      console.log('Cleaning up event connection:', eventId);
      this.clearTimer(connection);
      this.eventConnections.delete(eventId);
    }
  }

  // The event's live state, set up from the database on first use. Connections that arrive together share
  // one setup (#52), so a second setup can't replace the first and lose the sockets already registered on it.
  // Null when the event has no run.
  private getEventConnection(eventId: string): Promise<EventConnection | null> {
    const existing = this.eventConnections.get(eventId);

    if (existing) {
      return Promise.resolve(existing);
    }

    let setup = this.pendingSetups.get(eventId);

    if (!setup) {
      setup = this.setUpEventConnection(eventId).finally(() => this.pendingSetups.delete(eventId));
      this.pendingSetups.set(eventId, setup);
    }

    return setup;
  }

  private async setUpEventConnection(eventId: string): Promise<EventConnection | null> {
    const run = await getRun(eventId);

    if (!run) {
      return null;
    }

    // An event without languages can still show its title and slides; teams need a language, so it has none.
    const languages = await getLanguagesByCode(eventId);

    // Read again from the database (#95): its question may have been edited while no page was connected. An open
    // question keeps its timer (one saved before #47 has none).
    const activeItem = run.active_item && (await rebuildActiveItem(eventId, run.active_item, run.settings.gracePeriod));

    console.log('Initializing event connection for eventId', eventId);

    const connection: EventConnection = {
      eventId,
      queue: Promise.resolve(),
      eventName: run.event_name,
      teams: new Map(),
      run: {
        status: run.status,
        settings: run.settings,
        pause: run.pause
      },
      activeItem,
      languages,
      awaySince: new Map(),
      awayItems: new Map(),
      hosts: new Map(),
      controllerId: null
    };

    this.eventConnections.set(eventId, connection);

    // A question that was open when the server restarted keeps its deadline (or is marked time up).
    this.scheduleTimeUp(connection);

    return connection;
  }

  sendActiveItem(ws: ServerWebSocket<WebsocketData>, connection: EventConnection): void {
    const activeItem = connection.activeItem;

    if (ws.data.role === 'team' && activeItem && 'answers' in activeItem) {
      const team = ws.data;
      // A team sees only its own answer, without who graded it (#106).
      const own = activeItem.answers[team.id];
      const answers = own ? { [team.id]: { ...own, grader: null } } : {};

      ws.send(
        encode({
          type: 'ACTIVE_ITEM',
          activeItem: { ...activeItem, answers }
        })
      );
    } else {
      ws.send(encode({ type: 'ACTIVE_ITEM', activeItem }));
    }
  }

  sendRunStatus(ws: ServerWebSocket<WebsocketData>, connection: EventConnection): void {
    ws.send(encode({ type: 'RUN_STATUS', status: connection.run.status }));
    ws.send(this.encodePause(connection));
    ws.send(this.encodeCompletion(connection));
  }

  // What screens show once the run is completed (#115).
  private encodeCompletion(connection: EventConnection): string {
    const { settings } = connection.run;

    return encode({
      type: 'COMPLETION',
      completion: { message: settings.completionMessage, show: settings.showCompletionMessage }
    });
  }

  // What screens show while the run is paused (#25).
  private encodePause(connection: EventConnection): string {
    const { pause, settings } = connection.run;

    return encode({ type: 'PAUSE', pause: { message: settings.pauseMessage, ...pause } });
  }

  // Changes the paused run's state (#25) and tells every page; nothing when it's already so.
  private async setPause(connection: EventConnection, pause: StoredPause): Promise<void> {
    const current = connection.run.pause;

    if (current.endsAt === pause.endsAt && current.pausedMs === pause.pausedMs && current.replaced === pause.replaced) {
      return;
    }

    connection.run.pause = pause;
    await savePause(connection.eventId, pause);
    this.broadcastToAll(connection, this.encodePause(connection));
  }

  // A language's color changed (#8): open screens show it at once. (Other language changes wait for no run.)
  async reloadLanguages(eventId: string): Promise<void> {
    const connection = this.eventConnections.get(eventId);

    if (!connection) {
      return;
    }

    connection.languages = await getLanguagesByCode(eventId);
    this.broadcastToAll(connection, encode({ type: 'LANGUAGES', languages: connection.languages }));
  }

  sendLanguages(ws: ServerWebSocket<WebsocketData>, connection: EventConnection): void {
    ws.send(encode({ type: 'LANGUAGES', languages: connection.languages }));
  }

  async sendTeamStatuses(ws: ServerWebSocket<WebsocketData>, connection: EventConnection): Promise<void> {
    const teams = await listTeams(connection.eventId);
    const awayTotals = await getAwayTotals(connection.eventId);

    const teamStatuses = teams.map((team) => ({
      ...this.teamStatus(connection, team),
      awayMs: awayTotals.get(team.id) ?? 0
    }));

    ws.send(encode({ type: 'TEAM_STATUS', teams: teamStatuses }));
  }

  private markTeamSeen(eventId: string, teamId: string) {
    const seen = this.teamLastSeen.get(eventId) ?? new Map<string, number>();

    seen.set(teamId, Date.now());
    this.teamLastSeen.set(eventId, seen);
  }

  // Connected while a socket is open, else offline with the reason (#110). Also read by the admin page (#56), for
  // events that may not be open.
  teamConnection(eventId: string, teamId: string) {
    const lastSeenAt = this.teamLastSeen.get(eventId)?.get(teamId) ?? null;
    const connected = this.eventConnections.get(eventId)?.teams.has(teamId) ?? false;
    const status: TeamConnectionStatus = connected ? 'connected' : 'offline';
    const offlineReason = connected ? null : (this.teamOfflineReasons.get(`${eventId}:${teamId}`) ?? null);

    return { status, lastSeenAt, offlineReason };
  }

  // Whether a device has the team open right now (#110): only then may no other device join it.
  isTeamConnected(eventId: string, teamId: string) {
    return this.eventConnections.get(eventId)?.teams.has(teamId) ?? false;
  }

  private publishTeamConnection(eventId: string, id: string, number: number, status: TeamConnectionStatus) {
    this.server?.publish(
      `${eventId}:hosts`,
      encode({
        type: 'TEAM_STATUS',
        teams: [{ id, number, awaySince: null, ...this.teamConnection(eventId, id), status }]
      })
    );
  }

  // A team's entry in TEAM_STATUS (sent to hosts only: it has the join code).
  private teamStatus(connection: EventConnection, team: Team) {
    return {
      id: team.id,
      number: team.number,
      name: team.name,
      languageCode: team.language_code,
      joinCode: team.join_code,
      ...this.teamConnection(connection.eventId, team.id),
      awaySince: connection.awaySince.get(team.id) ?? null
    };
  }

  // Away detection's settings, as a team page needs them (#97).
  private sendAwaySettings(ws: ServerWebSocket<WebsocketData>, connection: EventConnection): void {
    const { awayDetection, awayGracePeriod } = connection.run.settings;

    ws.send(encode({ type: 'AWAY_SETTINGS', enabled: awayDetection, gracePeriod: awayGracePeriod }));
  }

  sendSettings(ws: ServerWebSocket<WebsocketData>, connection: EventConnection): void {
    ws.send(encode({ type: 'SETTINGS', settings: connection.run.settings }));
  }

  broadcastToAll(connection: EventConnection, message: string): void {
    this.server?.publish(`${connection.eventId}:hosts`, message);
    this.server?.publish(`${connection.eventId}:presenters`, message);
    this.server?.publish(`${connection.eventId}:judges`, message);
    this.server?.publish(`${connection.eventId}:teams`, message);
  }

  broadcastToManagers(connection: EventConnection, message: string): void {
    this.server?.publish(`${connection.eventId}:hosts`, message);
    this.server?.publish(`${connection.eventId}:presenters`, message);
    this.server?.publish(`${connection.eventId}:judges`, message);
  }

  broadcastActiveItemToManagers(connection: EventConnection) {
    const message = encode({ type: 'ACTIVE_ITEM', activeItem: connection.activeItem });

    this.server?.publish(`${connection.eventId}:hosts`, message);
    this.server?.publish(`${connection.eventId}:presenters`, message);
    this.server?.publish(`${connection.eventId}:judges`, message);
  }

  broadcastActiveItemToAll(connection: EventConnection) {
    const activeItem = connection.activeItem;
    const message = encode({ type: 'ACTIVE_ITEM', activeItem });

    this.broadcastActiveItemToManagers(connection);

    if (activeItem?.type === 'question' && 'answers' in activeItem) {
      connection.teams.forEach((teamWs) => this.sendActiveItem(teamWs, connection));
    } else {
      this.server?.publish(`${connection.eventId}:teams`, message);
    }
  }

  async saveActiveItem(connection: EventConnection, activeItem: ActiveItem | null): Promise<void> {
    await saveActiveItem(connection.eventId, activeItem);
  }

  // Timer (#47). The server only keeps a deadline (`endsAt`, server time) and broadcasts it when it changes;
  // pages count down on their own. One timeout marks the time up once the grace period has passed.

  private clearTimer(connection: EventConnection): void {
    clearTimeout(connection.timeUpTimer);
    clearInterval(connection.resendTimer);
    connection.timeUpTimer = undefined;
    connection.resendTimer = undefined;
  }

  private promptItem(connection: EventConnection) {
    const item = connection.activeItem;

    return item?.type === 'question' && item.phase === 'prompt' ? item : null;
  }

  // Schedules the time-up for the running question (or marks it at once when it's already past).
  private scheduleTimeUp(connection: EventConnection): void {
    this.clearTimer(connection);

    const item = this.promptItem(connection);

    if (!item || item.endsAt === null || item.isTimeUp) {
      return;
    }

    const delay = Math.max(item.endsAt + item.gracePeriod * 1000 - Date.now(), 0);

    // Through the event's queue, so the time-up can't interleave with a message changing the active item.
    connection.timeUpTimer = setTimeout(() => {
      connection.queue = connection.queue.then(() =>
        this.markTimeUp(connection).catch((error) => console.error('Timer failed for event', connection.eventId, error))
      );
    }, delay);

    connection.resendTimer = setInterval(() => this.broadcastActiveItemToAll(connection), RESEND_MS);
  }

  // `autoAdvance` false: End Timer (#21) never shows the answer on its own.
  private async markTimeUp(connection: EventConnection, autoAdvance = true): Promise<void> {
    const item = this.promptItem(connection);

    if (!item || item.endsAt === null || item.isTimeUp) {
      return;
    }

    // A timer that fired early (timers aren't exact) waits for the rest.
    if (Date.now() < item.endsAt + item.gracePeriod * 1000) {
      this.scheduleTimeUp(connection);
      return;
    }

    this.clearTimer(connection);
    item.isTimeUp = true;

    await this.saveActiveItem(connection, item);
    this.broadcastActiveItemToAll(connection);

    // Auto-advance (#23): the answer follows once the grace period has ended. Read when the time is up, so turning it
    // off stops a running question from advancing.
    if (autoAdvance && connection.run.settings.autoAdvance) {
      await this.handleSET_ACTIVE_ITEM(connection, { type: 'question', id: item.id, phase: 'answer' });
    }
  }

  // Starts (or restarts) the prompt's full time, or `seconds` (#21), with the run's grace period. While the run is
  // paused it waits, paused, with that time.
  private startTimer(connection: EventConnection, item: PromptItem, seconds = item.seconds): void {
    const ms = seconds * 1000;
    const paused = connection.run.status === 'paused';

    item.endsAt = paused ? null : Date.now() + ms;
    item.pausedMs = paused ? ms : null;
    item.gracePeriod = connection.run.settings.gracePeriod;
    item.isTimeUp = false;
    item.timerPaused = false;
  }

  // Whether the open question's time (and grace period) is still running.
  private isTimeRunning(item: PromptItem): boolean {
    return !item.isTimeUp && (item.endsAt !== null || item.pausedMs !== null);
  }

  // Pausing the run keeps the time left; resuming gives every page the same new deadline (#25).
  private async pauseOrResumeTimer(connection: EventConnection, status: RunStatus): Promise<void> {
    const item = this.promptItem(connection);

    // A timer the host paused on its own (#21) stays paused until they resume it.
    if (!item || item.isTimeUp || item.timerPaused) {
      return;
    }

    if (status === 'paused' && item.endsAt !== null) {
      item.pausedMs = Math.max(item.endsAt - Date.now(), 0);
      item.endsAt = null;
    } else if (status === 'in_progress' && item.pausedMs !== null) {
      item.endsAt = Date.now() + item.pausedMs;
      item.pausedMs = null;
    } else {
      return;
    }

    await this.saveActiveItem(connection, item);
    this.scheduleTimeUp(connection);
    this.broadcastActiveItemToAll(connection);
  }

  private async handleSUBMIT_ANSWER(
    ws: ServerWebSocket<TeamWebsocketData>,
    connection: EventConnection,
    answerText: string,
    questionId: string | undefined
  ): Promise<MessageResult | void> {
    const { id, languageId } = ws.data;
    const activeItem = connection.activeItem;

    if (activeItem?.type !== 'question' || activeItem.phase !== 'prompt') {
      return refused('The question isn’t open for answers right now.');
    }

    // Teams don't see the question while the event is paused (#25).
    if (connection.run.status === 'paused') {
      return refused('The event is paused: your answer wasn’t saved.');
    }

    if (questionId !== undefined && questionId !== activeItem.id) {
      return refused('That question has closed: your answer wasn’t saved.');
    }

    if (
      activeItem.isTimeUp ||
      (activeItem.endsAt !== null && Date.now() >= activeItem.endsAt + activeItem.gracePeriod * 1000)
    ) {
      return refused('Time is up: your answer wasn’t saved.');
    }

    if (activeItem.locked) {
      return refused('The host locked the question: your answer wasn’t saved.');
    }

    const translation = await getTranslation(activeItem.id, languageId);

    if (!translation) {
      return refused('This question has no translation in your team’s language. Tell the host.');
    }

    // True/False and Fill in the blank are graded as they're saved (#64); judges can override.
    const { points: autoPoints } = autoGrade(
      activeItem.questionType,
      translation.answer_key ?? '',
      answerText,
      activeItem.maxPoints
    );
    const answerId = await saveAnswer({
      questionId: activeItem.id,
      teamId: id,
      translationId: translation.id,
      text: answerText,
      autoPoints
    });

    activeItem.answers[id] = {
      answerId,
      teamId: id,
      teamNumber: ws.data.number,
      languageCode: translation.language_code,
      answerText,
      points: null,
      autoPoints,
      challenged: false,
      grader: null
    };

    this.broadcastActiveItemToManagers(connection);
    this.sendActiveItem(ws, connection);
    // A new answer clears its points.
    this.notifyResults(connection);
  }

  // Tells Results screens that team totals may have changed (#27).
  private notifyResults(connection: EventConnection) {
    this.server?.publish(`${connection.eventId}:results`, encode({ type: 'RESULTS_CHANGED' }));
  }

  private async handleSUBMIT_CHALLENGE(
    ws: ServerWebSocket<TeamWebsocketData>,
    connection: EventConnection,
    questionId: string,
    challenged: boolean
  ): Promise<MessageResult | void> {
    const activeItem = connection.activeItem;

    if (activeItem?.type !== 'question' || activeItem.phase !== 'answer' || activeItem.id !== questionId) {
      return refused('Challenges are only open while the question’s answer is shown.');
    }

    const answer = activeItem.answers[ws.data.id];

    if (!answer?.answerId) {
      return refused('Your team didn’t answer this question, so there’s nothing to challenge.');
    }

    await setAnswerChallenged(connection.eventId, answer.answerId, challenged);

    answer.challenged = challenged;

    await this.saveActiveItem(connection, activeItem);
    this.broadcastActiveItemToManagers(connection);
    this.sendActiveItem(ws, connection);
  }

  // The host disconnects a team's device (#110).
  private async handleDISCONNECT_TEAM(connection: EventConnection, teamId: string): Promise<MessageResult | void> {
    if (!(await this.disconnectTeam(connection.eventId, teamId))) {
      return refused('That team isn’t in this event.');
    }
  }

  // Closes the team's socket, if it's open, with its own close code (#110): its page goes back to the join screen
  // and doesn't reconnect on its own. Any device may then join with the team's code, that one too. Also used by the
  // admin page (#57), so the event needn't be open. False when the event has no such team.
  async disconnectTeam(eventId: string, teamId: string): Promise<boolean> {
    if (!(await getTeam(eventId, teamId))) {
      return false;
    }

    const teamWs = this.eventConnections.get(eventId)?.teams.get(teamId);

    if (teamWs) {
      teamWs.data.disconnected = true;
      teamWs.close(TEAM_DISCONNECTED_CLOSE_CODE, 'Disconnected by an organizer');
    }

    return true;
  }

  // Drops the event's state from memory and closes its sockets (#57). The pages reconnect, which sets the event
  // up again from the database, as after a restart. False when the event isn't open.
  resetEvent(eventId: string): boolean {
    return this.dropEvent(eventId, EVENT_RESET_CLOSE_CODE, 'The event was reset');
  }

  // Disconnect everyone (#100): for a live event in a bad state. A run in progress is paused first, so a running
  // timer keeps its time left; absences so far end now and count, and time while disconnected doesn't. Then the
  // event is dropped from memory and every socket closes with EVENT_DISCONNECTED_CLOSE_CODE: the pages wait for a
  // click on Reconnect, and the first one back sets the event up from the database. False when the event isn't open.
  async disconnectEvent(eventId: string): Promise<boolean> {
    const connection = this.eventConnections.get(eventId);

    if (!connection) {
      return false;
    }

    // After the messages already waiting, so nothing the pages sent is lost or overtakes the pause.
    const prepared = connection.queue.then(async () => {
      for (const [id, startedAt] of connection.awaySince) {
        connection.awaySince.delete(id);
        await this.endAbsence(connection, id, startedAt, Date.now());
      }

      if (connection.run.status === 'in_progress') {
        await this.handleUPDATE_RUN_STATUS(connection, 'paused');
      }
    });

    connection.queue = prepared.catch(() => {});
    await prepared;

    // Everyone may have left meanwhile; then there's nothing left to close.
    if (this.eventConnections.get(eventId) === connection) {
      connection.teams.forEach((ws) => (ws.data.disconnected = true));
      this.dropEvent(eventId, EVENT_DISCONNECTED_CLOSE_CODE, 'Disconnected by an organizer');
    }

    return true;
  }

  private dropEvent(eventId: string, code: number, reason: string): boolean {
    const connection = this.eventConnections.get(eventId);

    if (!connection) {
      return false;
    }

    console.log(`Dropping event connection (${reason}):`, eventId);
    this.clearTimer(connection);
    // Their sockets close after the event is gone, so mark the teams as offline here.
    [...connection.teams.values()].forEach((ws) => this.teamDisconnected(connection, ws));
    this.eventConnections.delete(eventId);

    const sockets = [...(this.eventSockets.get(eventId) ?? [])];

    this.eventSockets.delete(eventId);
    sockets.forEach((ws) => ws.close(code, reason));

    return true;
  }

  // A new join code for the team (#44): the old code and link stop working; its device stays connected.
  private async handleRENEW_JOIN_CODE(connection: EventConnection, teamId: string): Promise<MessageResult | void> {
    if (!(await this.renewTeamJoinCode(connection.eventId, teamId))) {
      return refused('That team isn’t in this event.');
    }
  }

  // Also used by the teams page, so the event needn't be open; an open Run screen gets the new code. Returns the
  // new code, or null when the event has no such team.
  async renewTeamJoinCode(eventId: string, teamId: string): Promise<string | null> {
    const joinCode = await renewJoinCode(eventId, teamId);

    if (joinCode) {
      this.server?.publish(`${eventId}:hosts`, encode({ type: 'TEAM_STATUS', teams: [{ id: teamId, joinCode }] }));
    }

    return joinCode;
  }

  // A new presenter code (#117): the old code and link stop working, and presenter screens opened with it close (they
  // reload and are sent to /join). Presenters signed in as owner or admin stay. Returns the code, or null without a run.
  async renewPresenterCode(eventId: string): Promise<string | null> {
    const presenterCode = await renewPresenterCode(eventId);

    if (presenterCode) {
      for (const ws of this.eventSockets.get(eventId) ?? []) {
        if (ws.data.role === 'presenter' && ws.data.session === null) {
          ws.close(SESSION_ENDED_CLOSE_CODE, 'Presenter code changed');
        }
      }
    }

    return presenterCode;
  }

  // `host`: the host device that changed it, absent when the server does (e.g. a pause slide).
  private async handleUPDATE_RUN_STATUS(
    connection: EventConnection,
    status: RunStatus,
    host?: HostWebsocketData
  ): Promise<void> {
    const previous = connection.run.status;

    await setRunStatus(connection.eventId, status);

    connection.run.status = status;

    const message = encode({ type: 'RUN_STATUS', status });

    this.broadcastToAll(connection, message);
    await this.pauseOrResumeTimer(connection, status);
    // The pause message's countdown and a replaced pause slide last until the run's status changes (#25).
    await this.setPause(connection, NO_PAUSE);

    // Resuming from a pause slide goes on to the next item (#25); at the last item it stays.
    if (previous === 'paused' && status === 'in_progress' && connection.activeItem?.type === 'pause') {
      const next = await nextItemRef(connection.eventId, itemRef(connection.activeItem));

      if (next) {
        await this.handleSET_ACTIVE_ITEM(connection, next);
      }
    }

    if (status === 'completed') {
      await this.lockForGrading(connection);
    }

    // Back to start: every team's time away starts again from 0 (#97), with no log or deductions (#108).
    if (status === 'not_started') {
      await this.resetAwayTotals(connection, host);
    }
  }

  // Complete locks the question on screen and every answered question (#23), so judges can grade them all even with
  // auto-lock off.
  private async lockForGrading(connection: EventConnection): Promise<void> {
    const activeItem = connection.activeItem;

    if (activeItem?.type === 'question' && (activeItem.phase === 'reading' || !activeItem.locked)) {
      await this.handleSET_QUESTION_LOCKED(connection, activeItem.id, true);
    }

    for (const questionId of await lockAnsweredQuestions(connection.eventId)) {
      this.broadcastToManagers(connection, encode({ type: 'QUESTION_LOCKED', questionId, locked: true }));
    }
  }

  // Changes some of the run's settings (#23, validated by RunSettingsUpdateSchema). They apply from the next question
  // opened: a running question keeps its timer and grace period. Every host screen gets them.
  private async handleUPDATE_SETTINGS(connection: EventConnection, update: RunSettingsUpdate): Promise<void> {
    const settings = { ...connection.run.settings, ...update };

    const previous = connection.run.settings;

    await saveRunSettings(connection.eventId, settings);
    connection.run.settings = settings;

    this.server?.publish(`${connection.eventId}:hosts`, encode({ type: 'SETTINGS', settings }));

    // Every screen shows the pause message (#25), saved while paused or not.
    if (settings.pauseMessage !== previous.pauseMessage) {
      this.broadcastToAll(connection, this.encodePause(connection));
    }

    // And the completion message (#115), or the item on screen in its place.
    if (
      settings.completionMessage !== previous.completionMessage ||
      settings.showCompletionMessage !== previous.showCompletionMessage
    ) {
      this.broadcastToAll(connection, this.encodeCompletion(connection));
    }

    // Team pages report absences only while away detection is on (#97); turned off, nobody is away.
    if (settings.awayDetection !== previous.awayDetection || settings.awayGracePeriod !== previous.awayGracePeriod) {
      if (!settings.awayDetection) {
        const teams = [...connection.awaySince.keys()].map((id) => ({ id, awaySince: null }));

        connection.awaySince.clear();
        connection.awayItems.clear();

        if (teams.length > 0) {
          this.server?.publish(`${connection.eventId}:hosts`, encode({ type: 'TEAM_STATUS', teams }));
        }
      }

      connection.teams.forEach((teamWs) => this.sendAwaySettings(teamWs, connection));
    }
  }

  // Away detection (#97). The team page went away (its tab hidden or its window unfocused): hosts see it at once.
  // Only reported while it's connected, so a network drop alone never shows as away.
  private handleAWAY_START(
    ws: ServerWebSocket<TeamWebsocketData>,
    connection: EventConnection,
    at: number
  ): MessageResult | void {
    if (!connection.run.settings.awayDetection) {
      return;
    }

    const awaySince = Math.min(at, Date.now());

    connection.awaySince.set(ws.data.id, awaySince);
    connection.awayItems.set(ws.data.id, absenceItemOf(connection.activeItem));
    this.server?.publish(
      `${connection.eventId}:hosts`,
      encode({ type: 'TEAM_STATUS', teams: [{ id: ws.data.id, awaySince }] })
    );
  }

  // The team's page is back (#97): its absence ends. Ignored when none is open (e.g. it ended when the socket closed).
  private async handleAWAY_END(
    ws: ServerWebSocket<TeamWebsocketData>,
    connection: EventConnection,
    at: number
  ): Promise<MessageResult | void> {
    const { id } = ws.data;
    const startedAt = connection.awaySince.get(id);

    if (startedAt === undefined) {
      return;
    }

    connection.awaySince.delete(id);
    await this.endAbsence(connection, id, startedAt, Math.min(at, Date.now()), ws);
  }

  // Ends a team's absence (#97): hosts see it's back, and the time beyond the grace period is added to its total while
  // the run is in progress. Its page, if still open, is told what counted.
  private async endAbsence(
    connection: EventConnection,
    id: string,
    startedAt: number,
    endedAt: number,
    ws?: ServerWebSocket<TeamWebsocketData>
  ): Promise<void> {
    const { awayDetection, awayGracePeriod } = connection.run.settings;
    const update: TeamStatusUpdate = { id, awaySince: null };
    const item = connection.awayItems.get(id) ?? null;

    connection.awayItems.delete(id);

    if (awayDetection && connection.run.status === 'in_progress') {
      const end = Math.max(startedAt, endedAt);
      const recorded = await recordAbsence(id, startedAt, end, awayGracePeriod, item);

      if (recorded.absence) {
        update.awayMs = recorded.awayMs;
        ws?.send(encode({ type: 'AWAY_TOTAL', awayMs: recorded.awayMs, absence: recorded.absence }));

        // The Results page shows each team's time away.
        if (recorded.absence.countedMs > 0) {
          this.notifyResults(connection);
        }
      }
    }

    this.server?.publish(`${connection.eventId}:hosts`, encode({ type: 'TEAM_STATUS', teams: [update] }));
  }

  // The host sets a team's time away back to 0 (#97, e.g. after a technical problem); its page shows it too. The
  // reset is in the team's log on the Results page and in the audit log, with the total before (#108).
  private async handleRESET_AWAY(
    connection: EventConnection,
    teamId: string,
    host: HostWebsocketData
  ): Promise<MessageResult | void> {
    const team = await getTeam(connection.eventId, teamId);

    if (!team) {
      return refused('That team isn’t in this event.');
    }

    const before = await resetTeamAway(teamId, host.name);

    if (before > 0) {
      await logAdminAction({
        user: { id: host.session.user_id },
        action: 'team.reset_away',
        event: { id: connection.eventId },
        details: { teamId, teamNumber: team.number, teamName: team.name, awayMs: before }
      });
    }

    this.server?.publish(
      `${connection.eventId}:hosts`,
      encode({ type: 'TEAM_STATUS', teams: [{ id: teamId, awayMs: 0 }] })
    );
    this.server?.publish(`${connection.eventId}:team:${teamId}`, encode({ type: 'AWAY_TOTAL', awayMs: 0 }));
    this.notifyResults(connection);
  }

  // Back to start sets every team's time away back to 0 (#97) and clears the log and deductions (#108), recorded in
  // the audit log. (Erase all answers does too, then resets the event.)
  private async resetAwayTotals(connection: EventConnection, host?: HostWebsocketData): Promise<void> {
    const awayReset = await resetAway(connection.eventId);

    if (host) {
      await logAwayReset({ id: host.session.user_id }, { id: connection.eventId }, 'back_to_start', awayReset);
    }

    const teams = await listTeams(connection.eventId);

    this.server?.publish(
      `${connection.eventId}:hosts`,
      encode({ type: 'TEAM_STATUS', teams: teams.map((team) => ({ id: team.id, awayMs: 0 })) })
    );
    this.server?.publish(`${connection.eventId}:teams`, encode({ type: 'AWAY_TOTAL', awayMs: 0 }));
    this.notifyResults(connection);
  }

  // One controlling host (#93). The first host device to connect controls the run; while none does (the one in
  // control disconnected), the next to connect takes it. Every host screen is told who controls it.
  private hostConnected(connection: EventConnection, ws: ServerWebSocket<HostWebsocketData>) {
    connection.hosts.set(ws.data.hostId, ws);

    if (connection.controllerId === null) {
      connection.controllerId = ws.data.hostId;
      this.sendHostControl(connection);
    } else {
      this.sendHostControl(connection, ws);
    }
  }

  // The device in control left: nobody controls the run until a host device takes control or connects.
  private hostDisconnected(connection: EventConnection, ws: ServerWebSocket<HostWebsocketData>) {
    connection.hosts.delete(ws.data.hostId);

    if (connection.controllerId === ws.data.hostId) {
      connection.controllerId = null;
      this.sendHostControl(connection);
    }
  }

  // Any host device may take control, e.g. when the one in control died (#93); that one becomes an observer.
  private handleTAKE_CONTROL(connection: EventConnection, ws: ServerWebSocket<HostWebsocketData>): MessageResult {
    if (connection.controllerId !== ws.data.hostId) {
      connection.controllerId = ws.data.hostId;
      this.sendHostControl(connection);
      console.log('Host took control for event', connection.eventId, ws.data.session.user_id);
    }

    return { ok: true };
  }

  // HOST_CONTROL to one host screen, or to all of them: each gets its own id, so it knows if it's in control.
  private sendHostControl(connection: EventConnection, only?: ServerWebSocket<HostWebsocketData>) {
    const controllerWs = connection.controllerId ? connection.hosts.get(connection.controllerId) : undefined;
    const controller = controllerWs
      ? {
          hostId: controllerWs.data.hostId,
          userId: controllerWs.data.session.user_id,
          name: controllerWs.data.name,
          device: controllerWs.data.device
        }
      : null;

    for (const hostWs of only ? [only] : connection.hosts.values()) {
      hostWs.send(encode({ type: 'HOST_CONTROL', hostId: hostWs.data.hostId, controller }));
    }
  }

  // The host says which item; the server builds it from the database (#95), with its answers (#54).
  private async handleSET_ACTIVE_ITEM(
    connection: EventConnection,
    ref: ActiveItemRef | null
  ): Promise<MessageResult | void> {
    const currentActiveItem = connection.activeItem;
    const nextActiveItem = ref && (await buildActiveItem(connection.eventId, ref));

    if (ref && !nextActiveItem) {
      return refused('That item isn’t in this event any more. Reload the page.');
    }

    const { settings } = connection.run;

    // The answer waits for the time to be up, unless the host allows Next before then (#23).
    if (
      !settings.earlyNext &&
      currentActiveItem?.type === 'question' &&
      currentActiveItem.phase === 'prompt' &&
      this.isTimeRunning(currentActiveItem) &&
      ref?.type === 'question' &&
      ref.id === currentActiveItem.id &&
      ref.phase === 'answer'
    ) {
      return refused('Teams still have time to answer. Wait until the time is up, or allow Next before time is up.');
    }

    // Auto-lock (#23): moving the screen away from a question that was open for answers (its prompt or its answer)
    // locks it, wherever it goes (#24: the host may jump to any item). Its own steps don't count.
    if (
      settings.autoLock &&
      currentActiveItem?.type === 'question' &&
      currentActiveItem.phase !== 'reading' &&
      !currentActiveItem.locked &&
      (nextActiveItem?.type !== 'question' || nextActiveItem.id !== currentActiveItem.id)
    ) {
      await this.handleSET_QUESTION_LOCKED(connection, currentActiveItem.id, true);
    }

    // Opening a question for answers starts its timer, unless question timers are off (#23).
    if (nextActiveItem?.type === 'question' && nextActiveItem.phase === 'prompt') {
      nextActiveItem.gracePeriod = settings.gracePeriod;

      if (settings.timers && !nextActiveItem.locked) {
        this.startTimer(connection, nextActiveItem);
      }
    }

    // A pause slide counts down from when it's shown (#25).
    if (nextActiveItem?.type === 'pause') {
      nextActiveItem.endsAt = nextActiveItem.seconds > 0 ? Date.now() + nextActiveItem.seconds * 1000 : null;
    }

    await this.saveActiveItem(connection, nextActiveItem);
    connection.activeItem = nextActiveItem;

    this.scheduleTimeUp(connection);
    this.broadcastActiveItemToAll(connection);

    // Showing a pause slide pauses the run (#25), with the slide on screen rather than the pause message.
    if (nextActiveItem?.type === 'pause') {
      if (connection.run.status === 'in_progress') {
        await this.handleUPDATE_RUN_STATUS(connection, 'paused');
      } else {
        await this.setPause(connection, NO_PAUSE);
      }
    } else if (connection.run.pause.replaced) {
      // Away from the pause slide, it's no longer replaced; the pause message stays, with its countdown.
      await this.setPause(connection, { ...connection.run.pause, replaced: false });
    }
  }

  // The pause message's own countdown (#25), started by hand while the run is paused and the message is on screen.
  private async handleSTART_PAUSE_TIMER(connection: EventConnection, seconds: number): Promise<MessageResult | void> {
    const refusal = this.pauseMessageRefusal(connection);

    if (refusal) {
      return refusal;
    }

    if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_PAUSE_SECONDS) {
      return refused('The countdown must be from 0:01 to 99:59.');
    }

    await this.setPause(connection, { ...connection.run.pause, endsAt: Date.now() + seconds * 1000, pausedMs: null });
  }

  private async handleREMOVE_PAUSE_TIMER(connection: EventConnection): Promise<MessageResult | void> {
    const refusal = this.pauseMessageRefusal(connection);

    if (refusal) {
      return refusal;
    }

    await this.setPause(connection, { ...connection.run.pause, endsAt: null, pausedMs: null });
  }

  // Pauses the pause message's countdown (#25), keeping the time left; resuming counts down from there again.
  private async handlePAUSE_PAUSE_TIMER(connection: EventConnection): Promise<MessageResult | void> {
    const { endsAt } = connection.run.pause;
    const refusal = this.pauseMessageRefusal(connection);

    if (refusal) {
      return refusal;
    }

    if (endsAt === null) {
      return refused('The countdown isn’t running.');
    }

    await this.setPause(connection, {
      ...connection.run.pause,
      endsAt: null,
      pausedMs: Math.max(endsAt - Date.now(), 0)
    });
  }

  private async handleRESUME_PAUSE_TIMER(connection: EventConnection): Promise<MessageResult | void> {
    const { pausedMs } = connection.run.pause;
    const refusal = this.pauseMessageRefusal(connection);

    if (refusal) {
      return refusal;
    }

    if (pausedMs === null) {
      return refused('The countdown isn’t paused.');
    }

    await this.setPause(connection, { ...connection.run.pause, endsAt: Date.now() + pausedMs, pausedMs: null });
  }

  // Why the pause message's countdown can't change now: the run isn't paused, or a pause slide is on screen.
  private pauseMessageRefusal(connection: EventConnection): MessageResult | null {
    if (connection.run.status !== 'paused') {
      return refused('The event isn’t paused.');
    }

    if (connection.activeItem?.type === 'pause' && !connection.run.pause.replaced) {
      return refused('The pause slide is on screen. Replace it with the pause message first.');
    }

    return null;
  }

  // Shows the pause message instead of the pause slide on screen (#25), without a countdown, until the run resumes.
  private async handleREPLACE_PAUSE_SLIDE(connection: EventConnection): Promise<MessageResult | void> {
    if (connection.run.status !== 'paused' || connection.activeItem?.type !== 'pause') {
      return refused('There’s no pause slide on screen.');
    }

    await this.setPause(connection, { ...NO_PAUSE, replaced: true });
  }

  // The Results page's tiers (#114) or a deduction (#108) were saved: open Results screens reload, so every organizer
  // sees the same ones.
  resultsChanged(eventId: string): void {
    this.server?.publish(`${eventId}:results`, encode({ type: 'RESULTS_CHANGED' }));
  }

  // A judge's assignment or role changed on the Permissions page (#28): open Grade pages reload the judges' parts.
  assignmentsChanged(eventId: string): void {
    this.server?.publish(`${eventId}:judges`, encode({ type: 'ASSIGNMENTS_CHANGED' }));
  }

  // A question was edited, added, moved or deleted on the Questions page (#95). Hosts and judges get it again
  // (QUESTION_CHANGED); when it's on screen, every page gets the rebuilt item, keeping its timer. Its automatic
  // points may have changed (a corrected key regrades), so Results screens reload. Through the event's queue, so
  // it can't interleave with a host message changing the item.
  questionChanged(eventId: string, questionId: string): void {
    const connection = this.eventConnections.get(eventId);

    if (!connection) {
      // Nothing live: the stored item is rebuilt when the event is next opened.
      return;
    }

    connection.queue = connection.queue
      .then(async () => {
        const [question] = await getQuestionsWithAnswers(eventId, questionId);
        const message = encode({ type: 'QUESTION_CHANGED', questionId, question: question ?? null });

        this.server?.publish(`${eventId}:hosts`, message);
        this.server?.publish(`${eventId}:judges`, message);
        // Slides sit before questions (#25): adding, moving or deleting one can move them.
        this.server?.publish(`${eventId}:hosts`, encode({ type: 'SLIDES_CHANGED', slides: await listSlides(eventId) }));

        const item = connection.activeItem;

        if (item?.type === 'question' && item.id === questionId) {
          connection.activeItem = await rebuildActiveItem(eventId, item);

          if (!connection.activeItem) {
            this.clearTimer(connection);
          }

          await this.saveActiveItem(connection, connection.activeItem);
          this.broadcastActiveItemToAll(connection);
        }

        this.notifyResults(connection);
      })
      .catch((error) => console.error('Question change failed for event', eventId, error));
  }

  // Slides were added, edited, moved or deleted (#25), or questions moved around them. Hosts get every slide again
  // (SLIDES_CHANGED); a slide on screen is rebuilt, keeping a pause slide's countdown. Through the event's queue.
  slidesChanged(eventId: string): void {
    const connection = this.eventConnections.get(eventId);

    if (!connection) {
      return;
    }

    connection.queue = connection.queue
      .then(async () => {
        this.server?.publish(`${eventId}:hosts`, encode({ type: 'SLIDES_CHANGED', slides: await listSlides(eventId) }));

        const item = connection.activeItem;

        if (item && item.type !== 'question') {
          connection.activeItem = await rebuildActiveItem(eventId, item);
          await this.saveActiveItem(connection, connection.activeItem);
          this.broadcastActiveItemToAll(connection);
        }
      })
      .catch((error) => console.error('Slide change failed for event', eventId, error));
  }

  private async handleSET_QUESTION_LOCKED(
    connection: EventConnection,
    questionId: string,
    locked: boolean
  ): Promise<MessageResult | void> {
    const activeItem = connection.activeItem;

    if (!(await setQuestionLocked(connection.eventId, questionId, locked))) {
      return refused('That question isn’t in this event.');
    }

    const message = encode({
      type: 'QUESTION_LOCKED',
      questionId,
      locked
    });

    this.broadcastToManagers(connection, message);

    if (activeItem?.type === 'question' && activeItem.phase !== 'reading' && activeItem.id === questionId) {
      activeItem.locked = locked;

      await this.saveActiveItem(connection, activeItem);
      this.broadcastActiveItemToAll(connection);
    }
  }

  private async handleSTART_TIMER(connection: EventConnection, seconds?: number): Promise<MessageResult | void> {
    const item = this.promptItem(connection);

    if (!item) {
      return refused('The timer only runs while a question is open for answers.');
    }

    this.startTimer(connection, item, seconds);
    await this.saveActiveItem(connection, item);
    this.scheduleTimeUp(connection);
    this.broadcastActiveItemToAll(connection);
  }

  // No time limit for the open question: teams can answer until the host moves on or locks it.
  private async handleREMOVE_TIMER(connection: EventConnection): Promise<MessageResult | void> {
    const item = this.promptItem(connection);

    if (!item) {
      return refused('The timer only runs while a question is open for answers.');
    }

    this.clearTimer(connection);
    item.endsAt = null;
    item.pausedMs = null;
    item.isTimeUp = false;
    item.timerPaused = false;
    await this.saveActiveItem(connection, item);
    this.broadcastActiveItemToAll(connection);
  }

  // Pauses the open question's countdown only (#21), keeping the time left. Not once the countdown has reached 0:
  // the grace period runs on.
  private async handlePAUSE_TIMER(connection: EventConnection): Promise<MessageResult | void> {
    const item = this.promptItem(connection);

    if (!item || !this.isTimeRunning(item)) {
      return refused('No timer is running.');
    }

    if (item.timerPaused) {
      return refused('The timer is already paused.');
    }

    if (item.endsAt !== null) {
      if (item.endsAt <= Date.now()) {
        return refused('The time is up; the grace period can’t be paused.');
      }

      item.pausedMs = item.endsAt - Date.now();
      item.endsAt = null;
    }

    item.timerPaused = true;
    await this.saveActiveItem(connection, item);
    this.scheduleTimeUp(connection);
    this.broadcastActiveItemToAll(connection);
  }

  // Ends the open question's time now (#21), grace period included, with or without a time limit: the deadline
  // moves to now and the time-up follows as if it had run out (answers refused), but without auto-advance.
  private async handleEND_TIMER(connection: EventConnection): Promise<MessageResult | void> {
    const item = this.promptItem(connection);

    if (!item || item.isTimeUp) {
      return refused('No question is open for answers.');
    }

    item.endsAt = Date.now() - item.gracePeriod * 1000;
    item.pausedMs = null;
    item.timerPaused = false;
    await this.markTimeUp(connection, false);
  }

  // Resumes a timer the host paused (#21): every page gets the same new deadline. While the run is paused, it stays
  // paused with the run and resumes with it.
  private async handleRESUME_TIMER(connection: EventConnection): Promise<MessageResult | void> {
    const item = this.promptItem(connection);

    if (!item?.timerPaused) {
      return refused('The timer isn’t paused.');
    }

    item.timerPaused = false;

    if (connection.run.status !== 'paused' && item.pausedMs !== null) {
      item.endsAt = Date.now() + item.pausedMs;
      item.pausedMs = null;
    }

    await this.saveActiveItem(connection, item);
    this.scheduleTimeUp(connection);
    this.broadcastActiveItemToAll(connection);
  }

  // A judge locks a question so it can be graded (#23: with auto-lock off, questions stay unlocked). Not one that's
  // open for answers: that's the host's call.
  private async handleLOCK_QUESTION(connection: EventConnection, questionId: string): Promise<MessageResult | void> {
    const activeItem = connection.activeItem;

    if (activeItem?.type === 'question' && activeItem.phase === 'prompt' && activeItem.id === questionId) {
      return refused('Teams are answering this question right now. The host can lock it.');
    }

    return await this.handleSET_QUESTION_LOCKED(connection, questionId, true);
  }

  private async handleUPDATE_POINTS(
    ws: ServerWebSocket<JudgeWebsocketData>,
    connection: EventConnection,
    answerId: string,
    points: number | null
  ): Promise<MessageResult | void> {
    const answer = await setAnswerPoints(connection.eventId, answerId, points, ws.data.session.user_id);

    if (!answer) {
      return refused('That answer isn’t in this event.');
    }

    this.notifyResults(connection);

    const message = encode({
      type: 'POINTS_UPDATED',
      questionId: answer.questionId,
      answerId,
      points,
      grader: answer.grader
    });

    this.broadcastToManagers(connection, message);

    const activeItem = connection.activeItem;

    if (activeItem && activeItem.type === 'question' && activeItem.id === answer.questionId) {
      const activeAnswer =
        activeItem.type === 'question' && activeItem.phase !== 'reading' ? activeItem.answers[answer.teamId] : null;

      if (activeAnswer) {
        activeAnswer.points = points;
        activeAnswer.grader = answer.grader;

        await this.saveActiveItem(connection, activeItem);
        this.broadcastActiveItemToAll(connection);
      }
    }
  }
}

// What was on screen when an absence started (#108): the question and its phase, or the slide.
function absenceItemOf(item: ActiveItem | null): AbsenceItem | null {
  if (!item) {
    return null;
  }

  return item.type === 'question'
    ? { type: 'question', number: item.number, phase: item.phase }
    : { type: item.type, number: item.number };
}
