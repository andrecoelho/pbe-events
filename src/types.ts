// Shared types used across server and frontend
import type { RunSettings, RunSettingsUpdate } from '@/runSettings';

export type { RunSettings, RunSettingsUpdate };

// P = Points, TF = True/False, FB = Fill in the Blank
export type QuestionType = 'P' | 'TF' | 'FB';

// A slide among the questions (#25): a regular slide, or a pause slide that pauses the event and counts down.
export type SlideType = 'slide' | 'pause';

// A slide as the Questions and Run pages load it. It sits right before question `beforeQuestion` (its number), or
// after the last question when that's null. Slides are numbered in that order, apart from the questions. `seconds`:
// a pause slide's countdown (0: none).
export type RunSlide = {
  id: string;
  number: number;
  type: SlideType;
  content: string;
  seconds: number;
  beforeQuestion: number | null;
  beforeQuestionId: string | null;
};

// What screens show while the run is paused (#25), sent to every page: the pause message (a run setting) with the
// host's own countdown for it (`endsAt`, server time, while it runs; `pausedMs`, the time left, while the host has
// paused it; both null with none), unless the item on screen is a pause slide that the host hasn't replaced with the
// message (`replaced`).
export type RunPause = { message: string; endsAt: number | null; pausedMs: number | null; replaced: boolean };

// What screens show once the run is completed (#115), sent to every page: the completion message (a run setting), or
// (`show` false) the item that was on screen, as it was.
export type RunCompletion = { message: string; show: boolean };

// Who graded an answer and when (#106): a person who gave or changed its points, or marked its question graded.
// `userId` and `name` are null when unknown (graded before this was recorded, or the account is gone). `at` is ms
// since the epoch.
export type Grader = { userId: string | null; name: string | null; at: number };

// A team's answer to a question as the live run, Run page and Grade screen show it (answerId null: no answer yet).
// `grader` is null until a person grades it: automatic points alone leave it ungraded. Teams never get it.
export type RunAnswer = {
  answerId: string | null;
  answerText: string | null;
  languageCode: string | null;
  teamId: string;
  teamNumber: number;
  points: number | null;
  autoPoints: number | null;
  challenged: boolean | null;
  grader: Grader | null;
};

// A question as the Run page and the Grade screen load it (GET /api/events/:id/run and /answers), with every
// team's answer keyed by team id. A TF question's `answer` is 'true' or 'false'. QUESTION_CHANGED sends one.
export type RunQuestion = {
  id: string;
  number: number;
  type: QuestionType;
  maxPoints: number;
  seconds: number;
  locked: boolean;
  translations: {
    languageCode: string;
    languageName: string;
    prompt: string;
    answer: string;
    clarification: string | null;
  }[];
  answers: Record<string, RunAnswer>;
};

// Which item the host puts on screen (#95): the server builds the ActiveItem itself from the database.
export type ActiveItemRef =
  | { type: 'slide'; id: string }
  | { type: 'question'; id: string; phase: 'reading' | 'prompt' | 'answer' };

// The item on screen, built by the server from the database (#95) and stored in runs.active_item.
export type ActiveItem =
  | { type: 'slide'; id: string; number: number; content: string }
  // A pause slide (#25): showing it pauses the run, and it counts down from when it was shown (`endsAt`, server time;
  // null with no countdown). Resuming goes on to the next item.
  | { type: 'pause'; id: string; number: number; content: string; seconds: number; endsAt: number | null }
  | {
      type: 'question';
      id: string;
      number: number;
      questionType: QuestionType;
      maxPoints: number;
      phase: 'reading';
      seconds: number;
      translations: Array<{ languageCode: string; prompt: string }>;
    }
  | {
      type: 'question';
      id: string;
      number: number;
      questionType: QuestionType;
      maxPoints: number;
      phase: 'prompt';
      seconds: number;
      locked: boolean;
      // The timer (#47), in server time (ms since the epoch): `endsAt` while it runs, `pausedMs` (time left)
      // while the run is paused, both null when there's no timer. Pages count down to `endsAt` on their own,
      // using their offset from the server clock (src/frontend/utils/serverClock.ts).
      endsAt: number | null;
      pausedMs: number | null;
      // The grace period (seconds) after `endsAt` during which answers are still taken: the run's setting when the
      // question opened (#23), so changing the setting doesn't move a running question's time-up.
      gracePeriod: number;
      // Set by the server once the time and the grace period have passed; answers are refused from then on.
      isTimeUp: boolean;
      // The host paused the timer itself (#21), apart from the run: it keeps `pausedMs` until RESUME_TIMER, even when
      // the run is paused and resumed meanwhile. Answers are still taken.
      timerPaused?: boolean;
      translations: Array<{ languageCode: string; prompt: string }>;
      answers: Record<string, RunAnswer>; // by team id
    }
  | {
      type: 'question';
      id: string;
      number: number;
      phase: 'answer';
      locked: boolean;
      translations: Array<{ languageCode: string; answer: string; clarification?: string | null }>;
      answers: Record<string, RunAnswer>; // by team id
    };

// A pause slide's countdown, and the pause message's (#25), go up to 99:59.
export const MAX_PAUSE_SECONDS = 5999;

// WebSocket close code for a host, judge or presenter socket whose session logged out or expired.
export const SESSION_ENDED_CLOSE_CODE = 4001;

// WebSocket close code for a team socket replaced by a newer one from the same device (another tab or window,
// #30). The replaced page stops reconnecting, so two tabs don't keep taking the team from each other.
export const TEAM_REPLACED_CLOSE_CODE = 4003;

// WebSocket close code for every socket of an event an admin reset in memory (#57). Pages reconnect as after
// a deploy, and the event's state is read again from the database.
export const EVENT_RESET_CLOSE_CODE = 4004;

// WebSocket close code for a team socket the host disconnected (#110). The team page doesn't reconnect on its own:
// it shows a button to join again.
export const TEAM_DISCONNECTED_CLOSE_CODE = 4005;

// WebSocket close code for every socket of an event an organizer disconnected (Disconnect everyone, #100). The run
// was paused first; the event is dropped from memory. Pages don't reconnect on their own: they show a Reconnect
// button, which reloads the page, so the room comes back together when told to.
export const EVENT_DISCONNECTED_CLOSE_CODE = 4006;

// ---------------------------------------------------------------------------------------------------------
// Live run WebSocket messages (#55), shared so the server and the pages can't drift apart.
// docs/WEBSOCKET_ARCHITECTURE.md describes when each is sent.

export type RunStatus = 'not_started' | 'in_progress' | 'paused' | 'completed';

// `color` is #rrggbb (#8).
export type LanguageInfo = { id: string; code: string; name: string; color: string };

// A team is online while a socket is open, else offline (#110).
export type TeamConnectionStatus = 'connected' | 'offline';

// Why an offline team went offline (#110): its page closed the connection as it went away (closed, reloaded,
// navigated elsewhere; close code 1001), the connection dropped, or the host disconnected it. Null when no device
// has connected since the server started.
export type TeamOfflineReason = 'left_page' | 'dropped' | 'disconnected';

export const OFFLINE_REASON_LABELS: Record<TeamOfflineReason, string> = {
  left_page: 'Left the page',
  dropped: 'Connection dropped',
  disconnected: 'Disconnected by an organizer'
};

// A team's entry in TEAM_STATUS (hosts only). Updates carry only the fields that changed.
export type TeamStatusUpdate = {
  id: string;
  number?: number;
  name?: string;
  languageCode?: string | null;
  joinCode?: string;
  status?: TeamConnectionStatus;
  lastSeenAt?: number | null;
  // Away detection (#97): when the team's page went away (server time, ms), or null while it's back (or offline);
  // and its counted time away in the run (ms beyond each absence's grace period).
  awaySince?: number | null;
  awayMs?: number;
  // While offline: why (null while online, or when no device has connected since the server started).
  offlineReason?: TeamOfflineReason | null;
};

// One absence the team page reported (#97), as the team is told about it: how long it was away, how much of that
// counted (the time beyond the grace period) and the grace period (seconds).
export type AwayAbsence = { awayMs: number; countedMs: number; gracePeriod: number };

// The host device in control of the run (#93): only it may change the run; other host devices observe.
export type RunController = { hostId: string; userId: string; name: string; device: string };

// Server → pages.
export type ServerMessage =
  // A socket the server refused when it opened. A team page: NOT_JOINED (this device never joined) goes to /join;
  // TAKEN_OVER (#110): this device had joined, but another device has taken the team since.
  | { type: 'CONNECTION_ERROR'; message: string; code?: 'NOT_JOINED' | 'TAKEN_OVER' }
  // A frame that wasn't valid (its ACK also says so).
  | { type: 'ERROR'; code: 'INVALID_MESSAGE'; message: string }
  | { type: 'EVENT_INFO'; event: { id: string; name: string } }
  | { type: 'TEAM_INFO'; team: { id: string; name: string; languageId: string; languageCode: string | null } }
  | { type: 'RUN_STATUS'; status: RunStatus }
  // Every page (#25): what to show while the run is paused, on connect and whenever it changes.
  | { type: 'PAUSE'; pause: RunPause }
  // Every page (#115): what to show once the run is completed, on connect and whenever a host changes it.
  | { type: 'COMPLETION'; completion: RunCompletion }
  // Hosts only (#23): the run's settings, on connect and whenever a host changes them.
  | { type: 'SETTINGS'; settings: RunSettings }
  | { type: 'LANGUAGES'; languages: Record<string, LanguageInfo> }
  // Teams (#97): whether away detection is on and its grace period (seconds), on connect and when a host changes them.
  | { type: 'AWAY_SETTINGS'; enabled: boolean; gracePeriod: number }
  // One team (#97): its counted time away (ms), on connect and when it changes; `absence` is the one just counted.
  | { type: 'AWAY_TOTAL'; awayMs: number; absence?: AwayAbsence }
  // Teams get only their own answer in `answers`.
  | { type: 'ACTIVE_ITEM'; activeItem: ActiveItem | null }
  | { type: 'TEAM_STATUS'; teams: TeamStatusUpdate[] }
  // Hosts only (#93), on connect and whenever control changes: this device's id and the device in control
  // (null while none is, e.g. after the controlling device disconnected). In control when the ids match.
  | { type: 'HOST_CONTROL'; hostId: string; controller: RunController | null }
  | { type: 'QUESTION_LOCKED'; questionId: string; locked: boolean }
  // Hosts and judges (#95): a question was edited, added, moved or deleted. `question` is null when it's gone or
  // can't be run (no translations); a page that can't place it in its list reloads the list.
  | { type: 'QUESTION_CHANGED'; questionId: string; question: RunQuestion | null }
  // Hosts (#25): every slide, after one was added, edited, moved or deleted, or questions moved around them.
  | { type: 'SLIDES_CHANGED'; slides: RunSlide[] }
  // `grader`: who gave the points (#106); null when they were cleared, which leaves the answer ungraded.
  | { type: 'POINTS_UPDATED'; questionId: string; answerId: string; points: number | null; grader: Grader | null }
  // Results screens only (#27): team totals may have changed, so reload them.
  | { type: 'RESULTS_CHANGED' }
  // Grade pages (#28): a judge's assignment or role changed, so reload the judges' parts.
  | { type: 'ASSIGNMENTS_CHANGED' };

// The server's answer to every page message that carried an `__ACK__` id (#53), with its clock (#47).
export type AckMessage = { type: 'ACK'; id: string; serverTime: number } & (
  | { ok: true }
  | { ok: false; error: string }
);

// Pages → server, by role. Every message may also carry `__ACK__` (WebSocketManager adds it).
type Ping = { type: 'PING' };

export type TeamClientMessage =
  | Ping
  // `questionId`: an answer resent after a reconnect is refused once its question has closed (#50).
  | { type: 'SUBMIT_ANSWER'; answer: string | boolean; questionId?: string }
  | { type: 'SUBMIT_CHALLENGE'; questionId: string; challenged: boolean }
  // Away detection (#97), in server time (ms): the page went away (tab hidden or window unfocused), and came back.
  // Counted only while connected (#110): the server ends an absence itself when the socket closes.
  | { type: 'AWAY_START'; at: number }
  | { type: 'AWAY_END'; at: number };

export type HostClientMessage =
  | Ping
  | { type: 'UPDATE_RUN_STATUS'; status: RunStatus }
  // Changes some of the run's settings (#23); they apply from the next question opened.
  | { type: 'UPDATE_SETTINGS'; settings: RunSettingsUpdate }
  // Which item to show (#95); the server builds it from the database, with its timer (#47) and answers (#54).
  | { type: 'SET_ACTIVE_ITEM'; item: ActiveItemRef | null }
  | { type: 'SET_QUESTION_LOCKED'; questionId: string; locked: boolean }
  // Restarts the open question's timer at its full time, or at `seconds` (1–3600, #21).
  | { type: 'START_TIMER'; seconds?: number }
  | { type: 'REMOVE_TIMER' }
  // Pauses / resumes the open question's countdown only (#21); the run's status doesn't change.
  | { type: 'PAUSE_TIMER' }
  // Ends the open question's time now, grace period included, as if it had run out (#21).
  | { type: 'END_TIMER' }
  | { type: 'RESUME_TIMER' }
  // The pause message's own countdown (#25), only while the run is paused: starts it at `seconds` (1–5999), or removes it.
  | { type: 'START_PAUSE_TIMER'; seconds: number }
  | { type: 'REMOVE_PAUSE_TIMER' }
  // Pauses / resumes the pause message's countdown (#25), keeping the time left.
  | { type: 'PAUSE_PAUSE_TIMER' }
  | { type: 'RESUME_PAUSE_TIMER' }
  // Shows the pause message instead of the pause slide on screen (#25), until the run resumes.
  | { type: 'REPLACE_PAUSE_SLIDE' }
  | { type: 'DISCONNECT_TEAM'; teamId: string }
  | { type: 'RENEW_JOIN_CODE'; teamId: string }
  // Sets the team's counted time away back to 0 (#97).
  | { type: 'RESET_AWAY'; teamId: string }
  // This device takes control of the run (#93); the one in control becomes an observer.
  | { type: 'TAKE_CONTROL' };

export type JudgeClientMessage =
  | Ping
  | { type: 'UPDATE_POINTS'; answerId: string; points: number | null; questionId?: string }
  // Locks a question so it can be graded (#23: with auto-lock off). Refused while it's open for answers.
  | { type: 'LOCK_QUESTION'; questionId: string };

export type PresenterClientMessage = Ping;

export type ResultsClientMessage = Ping;

// Admin page (Phase 3): the events open in the server's memory and who is connected to each (#56).
export type LiveConnectionRole = 'host' | 'judge' | 'presenter' | 'results' | 'team';

// One open socket of a signed-in person (host, presenter, judge or results screen), or of a presenter screen opened
// with the event's presenter code (#117: no user, so name, email and userId are empty).
export type LiveConnection = {
  role: Exclude<LiveConnectionRole, 'team'>;
  name: string;
  email: string;
  userId: string | null;
  // Hosts' and presenters' devices, e.g. "Chrome on Mac".
  device: string | null;
  // Server time (ms since the epoch).
  connectedAt: number;
  // The last message other than a ping.
  lastMessageAt: number | null;
};

// A row of the admin page's list of open events.
export type LiveEventSummary = {
  eventId: string;
  eventName: string;
  runStatus: RunStatus;
  // What the presenter shows, e.g. "Question 3 · answering"; null before the run starts.
  activeItem: string | null;
  counts: Record<LiveConnectionRole, number>;
  // Every team in the event.
  teamCount: number;
  lastMessageAt: number | null;
};

export type LiveConnectionsResponse = { serverTime: number; events: LiveEventSummary[] };

// Every team of an event, connected or not, on the admin page's event page.
export type AdminTeam = {
  id: string;
  number: number;
  name: string;
  languageCode: string | null;
  languageColor: string | null;
  status: TeamConnectionStatus;
  lastSeenAt: number | null;
  offlineReason: TeamOfflineReason | null;
  // While connected.
  connectedAt: number | null;
  lastMessageAt: number | null;
};

// What the admin audit log records (#61).
export type AuditAction =
  | 'event.reset'
  | 'event.disconnect_all'
  | 'event.transfer'
  | 'event.join'
  | 'event.leave'
  | 'team.release_device'
  | 'team.disconnect'
  | 'team.reset_away'
  | 'team.deduction'
  | 'question.clear_grades'
  | 'question.clear_answers'
  | 'user.update'
  | 'user.reset_link'
  | 'user.sign_out'
  | 'user.sign_out_session'
  | 'user.disable'
  | 'user.enable'
  | 'announcement.update'
  | 'announcement.clear';

// Time away in detail (#108): what was on screen when an absence started.
export type AbsenceItem =
  | { type: 'question'; number: number; phase: 'reading' | 'prompt' | 'answer' }
  | { type: 'slide' | 'pause'; number: number };

// One entry of a team's time away (#108): an absence that counted (`awayMs` long, `countedMs` of it beyond the grace
// period), or a host resetting the total (`awayMs` is the total before; `userName` who). Times are server ms.
export type AwayLogEntry =
  | {
      kind: 'absence';
      startedAt: number;
      endedAt: number;
      awayMs: number;
      countedMs: number;
      item: AbsenceItem | null;
    }
  | { kind: 'reset'; startedAt: number; awayMs: number; userName: string };

// A team's point deduction on the Results page (#108).
export type TeamDeduction = { points: number; updatedByName: string; updatedAt: string };

// One entry of the admin audit log (#61).
export type AuditLogEntry = {
  id: string;
  createdAt: string;
  userId: string;
  userEmail: string;
  action: AuditAction;
  eventId: string | null;
  eventName: string | null;
  details: Record<string, unknown>;
};

// `nextBefore`: pass as `before` for older entries; null when there are none.
export type AuditLogResponse = { entries: AuditLogEntry[]; nextBefore: string | null };

// A user on the admin page's Users section (#58). Times are ISO strings.
export type AdminUser = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  isSuperAdmin: boolean;
  disabledAt: string | null;
  createdAt: string;
  // When the email was last confirmed (#20); null when it never was, or an admin changed it since.
  emailVerifiedAt: string | null;
  eventCount: number;
  sessionCount: number;
  // To within a day (sessions are renewed daily); null when they've never signed in or it's long ago.
  lastActiveAt: string | null;
};

// `more`: there are more matches than shown; narrow the search.
export type AdminUsersResponse = { users: AdminUser[]; more: boolean };

// The admin users and events tables' sortable columns (`?sort=` on /api/admin/users and /api/admin/events,
// with `dir=asc|desc`).
export const ADMIN_USER_SORTS = ['name', 'email', 'events', 'devices', 'lastActive', 'joined'] as const;
export type AdminUserSort = { column: (typeof ADMIN_USER_SORTS)[number]; direction: 'asc' | 'desc' };
export const ADMIN_EVENT_SORTS = ['name', 'owner', 'people', 'teams', 'questions', 'run', 'created'] as const;
export type AdminEventSort = { column: (typeof ADMIN_EVENT_SORTS)[number]; direction: 'asc' | 'desc' };

// A device a user is signed in on (#98). `key` names the session without giving away its id (the cookie);
// `current` is the admin's own session. `location` is null until it's looked up (#99).
export type AdminUserSession = {
  key: string;
  device: string;
  userAgent: string | null;
  ip: string | null;
  location: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  current: boolean;
};

export type AdminUserResponse = {
  user: AdminUser;
  // False when the email's domain can't receive mail at all (#20), such as "gmail.con".
  emailCanReceiveMail: boolean;
  events: { id: string; name: string; role: string }[];
  sessions: AdminUserSession[];
};

// A one-time password reset link (#58): the page's path, to put after the site's address.
export type ResetLinkResponse = { path: string; expiresAt: string };

// A row of the admin page's Events section (#59).
export type AdminEventListItem = {
  id: string;
  name: string;
  createdAt: string;
  owner: { email: string; name: string } | null;
  peopleCount: number;
  teamCount: number;
  questionCount: number;
  runStatus: RunStatus | null;
  // Open in the server's memory right now.
  live: boolean;
};

export type AdminEventsResponse = { events: AdminEventListItem[]; more: boolean };

export type AdminEventResponse = {
  serverTime: number;
  event: { id: string; name: string };
  // The viewer's own role on the event; null for a super admin who isn't in it.
  myRole: 'owner' | 'admin' | 'judge' | null;
  // Null when the event isn't open in the server's memory.
  live: { runStatus: RunStatus; activeItem: string | null; connections: LiveConnection[] } | null;
  teams: AdminTeam[];
};

// The admin page's Health section (#60). Times are ms since the epoch (server time).
export type HealthResponse = {
  serverTime: number;
  version: { commit: string | null; environment: string; bun: string; startedAt: number };
  process: { uptimeSeconds: number; rssBytes: number; heapUsedBytes: number; heapTotalBytes: number };
  // Null when the database couldn't be reached (`databaseError` says why).
  database: {
    latencyMs: number;
    sizeBytes: number;
    latestMigration: { name: string; appliedAt: string } | null;
  } | null;
  databaseError: string | null;
  live: { events: number; sockets: number };
  problems: {
    totals: { error: number; warn: number };
    recent: { time: number; level: 'error' | 'warn'; message: string }[];
  };
};

// The announcement banner (#62). `updatedAt` tells a changed message apart, so a dismissed one comes back when edited.
export type Announcement = {
  message: string;
  level: 'info' | 'warning';
  // ISO time after which it's hidden; null: until cleared.
  endsAt: string | null;
  updatedAt: string;
};

// What an event has so far (#69, #71): the home page's checklist and the event list's hint.
export type EventCounts = {
  languages: number;
  questions: number;
  // Questions without a translation in at least one of the event's languages.
  questionsMissingTranslations: number;
  // Fill in the blank questions whose blanks and answer parts don't line up (#14, src/fillInTheBlank.ts).
  questionsWithBlankProblems: number;
  teams: number;
  // Teams whose device joined with the join code.
  teamsJoined: number;
  slides: number;
  judges: number;
};

// How far the event's run has got, for the event list: the open question and how many are graded.
export type RunProgress = {
  questions: number;
  // The number of the question on screen, or null when none is.
  currentQuestion: number | null;
  // Questions with answers, every one of them graded by a person (#106).
  questionsGraded: number;
};

// An event's home page (#69): what's ready and what's missing, and whether it's live.
export type EventOverviewResponse = {
  counts: EventCounts;
  runStatus: RunStatus;
  // Teams connected right now (0 when the event isn't open in the server's memory).
  teamsConnected: number;
  // Every team's join code, for "Copy join codes".
  teams: { number: number; name: string; joinCode: string }[];
  // Opens the presenter screen at /join without signing in (#117).
  presenterCode: string;
};

// A row of the event list (#71). `counts` is only there for owners and admins.
export type EventListEntry = {
  id: string;
  name: string;
  roleId: 'owner' | 'admin' | 'judge';
  createdAt: string;
  // Chosen by the event's owners and admins (#72).
  tags: readonly string[];
  // When it was archived; null when it isn't.
  archivedAt: string | null;
  runStatus: RunStatus;
  counts: EventCounts | null;
  // For every role, so judges see how far grading has got.
  progress: RunProgress;
};
