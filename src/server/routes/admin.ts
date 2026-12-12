// The admin page's API (Phase 3). Super admins see every event; event admins (owner or admin) see theirs (#89).
import { isQuestionGraded } from '@/grading';
import { auth, eventRoleOrSuperAdmin, json, superAdmin } from '@/server/http/middleware';
import { badRequest, notFound, route } from '@/server/http/route';
import { readSort } from '@/server/http/sortParam';
import { joinEvent, leaveEvent, listAllEvents, transferOwnership } from '@/server/services/adminEvents';
import { listAdminActions, logAdminAction } from '@/server/services/audit';
import { getEventName } from '@/server/services/events';
import { databaseInfo, processInfo, versionInfo } from '@/server/services/health';
import { recentProblems } from '@/server/recentErrors';
import { getEventRole, listEventIdsForRoles, MANAGER_ROLES } from '@/server/services/permissions';
import { countTeams, getTeam, listTeams } from '@/server/services/teams';
import { findUserByEmail, getUsersByIds } from '@/server/services/users';
import type { Routes } from '@/server/types';
import type { LiveSocket, WebSocketServer } from '@/server/webSocket';
import type {
  ActiveItem,
  AdminEventResponse,
  AdminEventsResponse,
  AuditLogResponse,
  HealthResponse,
  LiveConnection,
  LiveConnectionRole,
  LiveConnectionsResponse
} from '@/types';
import { ADMIN_EVENT_SORTS } from '@/types';
import { z } from 'zod';

const EVENTS_PAGE = 50;

const Transfer = z.object({ email: z.string().trim().min(1, 'Enter the new owner’s email.') });

// The event, or a 404.
async function findEvent(id: string) {
  const event = await getEventName(id);

  if (!event) {
    throw notFound('Event not found');
  }

  return event;
}

const ROLE_ORDER: Record<LiveConnection['role'], number> = { host: 0, presenter: 1, judge: 2, results: 3 };

const AUDIT_PAGE = 50;

const latest = (times: (number | null)[]) =>
  times.reduce<number | null>((max, t) => (t !== null && (max === null || t > max) ? t : max), null);

// The signed-in people's sockets, named, and presenter screens opened with the presenter code (#117), each its own
// row; hosts first.
async function namedConnections(sockets: LiveSocket[]): Promise<LiveConnection[]> {
  const people = sockets.filter((s) => s.role !== 'team' && (s.userId || s.role === 'presenter'));
  const users = await getUsersByIds([...new Set(people.flatMap((s) => (s.userId ? [s.userId] : [])))]);

  return people
    .map((socket): LiveConnection => {
      const user = socket.userId ? users.get(socket.userId) : undefined;
      const name = !socket.userId
        ? ''
        : user
          ? `${user.first_name} ${user.last_name}`.trim() || user.email
          : 'Deleted user';

      return {
        role: socket.role as LiveConnection['role'],
        name,
        email: user?.email ?? '',
        userId: socket.userId,
        device: socket.device,
        connectedAt: socket.connectedAt,
        lastMessageAt: socket.lastMessageAt
      };
    })
    .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.name.localeCompare(b.name));
}

// A short label for what the event shows right now.
export function describeActiveItem(item: ActiveItem | null) {
  if (!item) {
    return null;
  }

  switch (item.type) {
    case 'slide':
      return `Slide ${item.number}`;
    case 'pause':
      return `Pause slide ${item.number}`;
    case 'question':
      if (item.phase === 'reading') {
        return `Question ${item.number} · reading`;
      }

      if (item.phase === 'answer') {
        return `Question ${item.number} · answer shown`;
      }

      return `Question ${item.number} · ${isQuestionGraded(item.answers) ? 'graded' : item.locked ? 'locked' : item.isTimeUp ? 'time up' : 'answering'}`;
  }
}

export function createAdminRoutes(wsServer: WebSocketServer): Routes {
  return {
    // The events open in memory, one summary each (#56): all of them for super admins, the ones they manage for
    // everyone else.
    '/api/admin/connections': {
      GET: route(auth(), async ({ user }): Promise<LiveConnectionsResponse> => {
        const managed = user.is_super_admin ? null : await listEventIdsForRoles(user.id, MANAGER_ROLES);
        const events = wsServer.liveEvents().filter((event) => !managed || managed.has(event.eventId));
        const teamCounts = await countTeams(events.map((event) => event.eventId));

        return {
          serverTime: Date.now(),
          events: events
            .map((event) => {
              const counts: Record<LiveConnectionRole, number> = {
                host: 0,
                presenter: 0,
                judge: 0,
                results: 0,
                team: 0
              };

              event.sockets.forEach((socket) => counts[socket.role]++);

              return {
                eventId: event.eventId,
                eventName: event.eventName,
                runStatus: event.runStatus,
                activeItem: describeActiveItem(event.activeItem),
                counts,
                teamCount: teamCounts.get(event.eventId) ?? 0,
                lastMessageAt: latest(event.sockets.map((socket) => socket.lastMessageAt))
              };
            })
            .sort((a, b) => a.eventName.localeCompare(b.eventName))
        };
      })
    },

    // One event: who is connected, and every team with its connection (#56). Works for events that aren't open.
    '/api/admin/events/:id': {
      GET: route(
        eventRoleOrSuperAdmin(...MANAGER_ROLES),
        async ({ params: { id = '' }, user }): Promise<AdminEventResponse> => {
          const event = await findEvent(id);
          const myRole = await getEventRole(id, user.id);
          const live = wsServer.liveEvent(id);
          const teamSockets = new Map((live?.sockets ?? []).flatMap((s) => (s.team ? [[s.team.id, s]] : [])));
          const teams = await listTeams(id);

          return {
            serverTime: Date.now(),
            event,
            myRole: myRole?.role_id ?? null,
            live: live && {
              runStatus: live.runStatus,
              activeItem: describeActiveItem(live.activeItem),
              connections: await namedConnections(live.sockets)
            },
            teams: teams.map((team) => {
              const socket = teamSockets.get(team.id);

              return {
                id: team.id,
                number: team.number,
                name: team.name,
                languageCode: team.language_code,
                languageColor: team.language_color,
                ...wsServer.teamConnection(id, team.id),
                connectedAt: socket?.connectedAt ?? null,
                lastMessageAt: socket?.lastMessageAt ?? null
              };
            })
          };
        }
      )
    },

    // The running version, uptime, memory, database and the last errors (#60). Super admins only.
    '/api/admin/health': {
      GET: route(superAdmin(), async (): Promise<HealthResponse> => {
        const events = wsServer.liveEvents();
        const problems = recentProblems();
        let database: HealthResponse['database'] = null;
        let databaseError: string | null = null;

        try {
          database = await databaseInfo();
        } catch (error) {
          databaseError = error instanceof Error ? error.message : String(error);
        }

        return {
          serverTime: Date.now(),
          version: versionInfo(),
          process: processInfo(),
          database,
          databaseError,
          live: { events: events.length, sockets: events.reduce((sum, event) => sum + event.sockets.length, 0) },
          problems: { totals: problems.totals, recent: problems.entries }
        };
      })
    },

    // Every event; ?q= matches its name or its owner's email (#59). ?sort= (a column of ADMIN_EVENT_SORTS) and
    // dir=asc|desc order them before 50 are taken; without sort, newest first. ?offset= skips that many (Load
    // more). Super admins only.
    '/api/admin/events': {
      GET: route(superAdmin(), async ({ req }): Promise<AdminEventsResponse> => {
        const params = new URL(req.url).searchParams;
        const query = params.get('q') ?? '';
        const offset = Math.max(0, Math.floor(Number(params.get('offset')) || 0));
        const rows = await listAllEvents(query, EVENTS_PAGE + 1, readSort(params, ADMIN_EVENT_SORTS), offset);
        const open = new Set(wsServer.liveEvents().map((event) => event.eventId));

        return {
          events: rows.slice(0, EVENTS_PAGE).map((row) => ({
            id: row.id,
            name: row.name,
            createdAt: new Date(row.created_at).toISOString(),
            owner: row.owner_email ? { email: row.owner_email, name: row.owner_name ?? '' } : null,
            peopleCount: row.people_count,
            teamCount: row.team_count,
            questionCount: row.question_count,
            runStatus: row.run_status as AdminEventsResponse['events'][number]['runStatus'],
            live: open.has(row.id)
          })),
          more: rows.length > EVENTS_PAGE
        };
      })
    },

    // Makes another user the owner; the previous owner stays on as an admin (#59).
    '/api/admin/events/:id/transfer': {
      POST: route(superAdmin(), json(Transfer), async ({ params: { id = '' }, body, user }) => {
        const event = await findEvent(id);
        const newOwner = await findUserByEmail(body.email);

        if (!newOwner) {
          throw badRequest('No account uses that email. They need to sign up first.');
        }

        const previousOwnerId = await transferOwnership(id, newOwner.id);
        const previous = previousOwnerId ? (await getUsersByIds([previousOwnerId])).get(previousOwnerId) : undefined;

        await logAdminAction({
          user,
          action: 'event.transfer',
          event,
          target: newOwner,
          details: { previousOwnerEmail: previous?.email ?? null }
        });

        return {};
      })
    },

    // A super admin adds themself to the event as an admin, to help debug it (#59), and leaves again.
    '/api/admin/events/:id/join': {
      POST: route(superAdmin(), async ({ params: { id = '' }, user }) => {
        const event = await findEvent(id);

        if (!(await joinEvent(id, user.id))) {
          throw badRequest('You already have a role on this event.');
        }

        await logAdminAction({ user, action: 'event.join', event });

        return {};
      })
    },

    '/api/admin/events/:id/leave': {
      POST: route(superAdmin(), async ({ params: { id = '' }, user }) => {
        const event = await findEvent(id);

        if (!(await leaveEvent(id, user.id))) {
          throw badRequest(
            'You can only leave an event you’re on as an admin or judge. Transfer it first if you own it.'
          );
        }

        await logAdminAction({ user, action: 'event.leave', event });

        return {};
      })
    },

    // Disconnect everyone (#100): pauses a run in progress, drops the event from memory and closes every socket;
    // the pages wait for a click on Reconnect.
    '/api/admin/events/:id/disconnect': {
      POST: route(eventRoleOrSuperAdmin(...MANAGER_ROLES), async ({ params: { id = '' }, user }) => {
        if (!(await wsServer.disconnectEvent(id))) {
          throw badRequest('This event isn’t open: none of its screens are connected.');
        }

        await logAdminAction({ user, action: 'event.disconnect_all', event: await getEventName(id) });

        return {};
      })
    },

    // Disconnects a team's device, as the host's Disconnect does (#57, #110).
    '/api/admin/events/:id/teams/:teamId/disconnect': {
      POST: route(eventRoleOrSuperAdmin(...MANAGER_ROLES), async ({ params: { id = '', teamId = '' }, user }) => {
        const team = await getTeam(id, teamId);

        if (!team || !(await wsServer.disconnectTeam(id, teamId))) {
          throw notFound('Team not found');
        }

        await logAdminAction({
          user,
          action: 'team.disconnect',
          event: await getEventName(id),
          details: { teamId, teamNumber: team.number, teamName: team.name }
        });

        return {};
      })
    },

    // The audit log (#61), newest first, a page at a time. Super admins only.
    '/api/admin/audit-log': {
      GET: route(superAdmin(), async ({ req }): Promise<AuditLogResponse> => {
        const before = new URL(req.url).searchParams.get('before') ?? undefined;
        const rows = await listAdminActions(AUDIT_PAGE + 1, before);
        const entries = rows.slice(0, AUDIT_PAGE);

        return {
          entries: entries.map((row) => ({
            id: row.id,
            createdAt: new Date(row.created_at).toISOString(),
            userId: row.user_id,
            userEmail: row.user_email,
            action: row.action,
            eventId: row.event_id,
            eventName: row.event_name,
            details: row.details
          })),
          nextBefore: rows.length > AUDIT_PAGE ? entries.at(-1)!.id : null
        };
      })
    }
  };
}
