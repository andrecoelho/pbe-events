import { eventRole, json } from '@/server/http/middleware';
import { badRequest, notFound, route } from '@/server/http/route';
import {
  addPermission,
  getEventRole,
  listEventPermissions,
  MANAGER_ROLES,
  removePermission,
  roleChangeError,
  updatePermission,
  type Role
} from '@/server/services/permissions';
import { getAssignmentContext, listJudgeAssignments, setJudgeAssignment } from '@/server/services/judgeAssignments';
import type { Routes } from '@/server/types';
import type { WebSocketServer } from '@/server/webSocket';
import { formatQuestionSet, parseQuestionSet } from '@/judgeAssignments';
import { z } from 'zod';

const required = 'userId and roleId are required';
const UserRole = z.object({
  userId: z.string({ error: required }).min(1, required),
  roleId: z.enum(['owner', 'admin', 'judge'], { error: required })
});
// The person's role on the event, or null.
const currentRole = async (eventId: string, userId: string): Promise<Role | null> =>
  (await getEventRole(eventId, userId))?.role_id ?? null;

// 400 when the change would add, change or remove an owner (#90).
function checkRoleChange(current: Role | null, next: Role | null) {
  const error = roleChangeError(current, next);

  if (error) {
    throw badRequest(error);
  }
}

const UserOnly = z.object({ userId: z.string({ error: 'userId is required' }).min(1, 'userId is required') });

// A judge's assignment (#28): questions as a question set, teams and languages as ids; each empty for "all".
const AssignmentBody = z.object({
  userId: z.string({ error: 'userId is required' }).min(1, 'userId is required'),
  questions: z.string().max(500),
  teamIds: z.array(z.string()).max(1000),
  languageIds: z.array(z.string()).max(100)
});

export const createPermissionRoutes = (wsServer: WebSocketServer): Routes => ({
  '/api/events/:id/permissions': {
    GET: route(eventRole(...MANAGER_ROLES), async ({ event }) => {
      const [permissions, judges, context] = await Promise.all([
        listEventPermissions(event.id),
        listJudgeAssignments(event.id),
        getAssignmentContext(event.id)
      ]);

      return {
        eventName: event.name,
        permissions,
        // Judges' assignments (#28) and what they're made of.
        assignments: Object.fromEntries(judges.map((judge) => [judge.userId, judge.assignment])),
        ...context
      };
    }),

    POST: route(eventRole(...MANAGER_ROLES), json(UserRole), async ({ event, body }) => {
      const current = await currentRole(event.id, body.userId);

      if (current) {
        throw badRequest('They already have a role on this event. Change it instead.');
      }

      checkRoleChange(current, body.roleId);
      await addPermission(event.id, body.userId, body.roleId);
      return {};
    }),

    PATCH: route(eventRole(...MANAGER_ROLES), json(UserRole), async ({ event, body }) => {
      const current = await currentRole(event.id, body.userId);

      if (!current) {
        throw notFound('They don’t have a role on this event.');
      }

      checkRoleChange(current, body.roleId);
      await updatePermission(event.id, body.userId, body.roleId);
      wsServer.assignmentsChanged(event.id);
      return {};
    }),

    DELETE: route(eventRole(...MANAGER_ROLES), json(UserOnly), async ({ event, body }) => {
      checkRoleChange(await currentRole(event.id, body.userId), null);
      await removePermission(event.id, body.userId);
      wsServer.assignmentsChanged(event.id);
      return {};
    })
  },

  '/api/events/:id/permissions/assignment': {
    PUT: route(eventRole(...MANAGER_ROLES), json(AssignmentBody), async ({ event, body }) => {
      if ((await currentRole(event.id, body.userId)) !== 'judge') {
        throw badRequest('Only judges have assignments.');
      }

      const context = await getAssignmentContext(event.id);
      const parsed = parseQuestionSet(
        body.questions,
        context.questions.map((question) => question.number)
      );

      if (!parsed.ok) {
        throw badRequest(parsed.error);
      }

      const teamIds = new Set(context.teams.map((team) => team.id));
      const languageIds = new Set(context.languages.map((language) => language.id));

      if (body.teamIds.some((id) => !teamIds.has(id)) || body.languageIds.some((id) => !languageIds.has(id))) {
        throw badRequest('A team or language in the assignment isn’t on this event any more. Reload the page.');
      }

      const assignment = {
        questions: formatQuestionSet(parsed.terms),
        teamIds: [...new Set(body.teamIds)],
        languageIds: [...new Set(body.languageIds)]
      };

      await setJudgeAssignment(event.id, body.userId, assignment);
      wsServer.assignmentsChanged(event.id);

      return { assignment };
    })
  }
});
