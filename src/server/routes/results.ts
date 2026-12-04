import { MAX_CUTOFF, MIN_CUTOFF } from '@/resultsTiers';
import { eventRole, json } from '@/server/http/middleware';
import { notFound, route } from '@/server/http/route';
import { logAdminAction } from '@/server/services/audit';
import { getAwayLogs } from '@/server/services/away';
import { MANAGER_ROLES } from '@/server/services/permissions';
import { getTeam } from '@/server/services/teams';
import {
  countQuestionsBeingGraded,
  getAnswerExport,
  getMaxPoints,
  getResultsTiers,
  getTeamScores,
  saveDeduction,
  saveResultsTiers
} from '@/server/services/results';
import { getRun } from '@/server/services/runs';
import type { Routes } from '@/server/types';
import type { WebSocketServer } from '@/server/webSocket';
import { z } from 'zod';

const cutoff = z.number().int().min(MIN_CUTOFF).max(MAX_CUTOFF);
const Tiers = z
  .object({
    reference: z.number().int().positive().nullable(),
    firstPlacePercent: cutoff,
    secondPlacePercent: cutoff
  })
  .refine((tiers) => tiers.secondPlacePercent < tiers.firstPlacePercent, {
    message: 'The 2nd place cutoff must be below the 1st place cutoff'
  });

// A team's deduction (#108), in whole points.
const Deduction = z.object({ points: z.number().int().min(1).max(10000) });

export const createResultsRoutes = (wsServer: WebSocketServer): Routes => {
  const changeDeduction = async (
    event: { id: string; name: string },
    user: { id: string; email: string; first_name: string; last_name: string },
    teamId: string,
    points: number | null
  ) => {
    const team = await getTeam(event.id, teamId);

    if (!team) {
      throw notFound('That team isn’t in this event.');
    }

    const userName = `${user.first_name} ${user.last_name}`.trim() || user.email;
    const previous = await saveDeduction(teamId, points, userName);

    if (previous !== points) {
      await logAdminAction({
        user,
        action: 'team.deduction',
        event,
        details: { teamId, teamNumber: team.number, teamName: team.name, from: previous, to: points }
      });
      wsServer.resultsChanged(event.id);
    }

    return { points };
  };

  return {
    '/api/events/:id/results': {
      GET: route(eventRole(...MANAGER_ROLES), async ({ event }) => {
        const [maxPoints, scores, questionsBeingGraded, run, tiers, awayLogs] = await Promise.all([
          getMaxPoints(event.id),
          getTeamScores(event.id),
          countQuestionsBeingGraded(event.id),
          getRun(event.id),
          getResultsTiers(event.id),
          getAwayLogs(event.id)
        ]);
        // Each team's time away entry by entry (#108).
        const teams = scores.map((team) => ({ ...team, awayLog: awayLogs.get(team.id) ?? [] }));

        // The results are final once every answer is graded (#106). The time away column shows with away detection
        // on (#97), or once a team has some.
        const awayDetection = run?.settings.awayDetection ?? false;

        return { eventName: event.name, maxPoints, teams, questionsBeingGraded, awayDetection, tiers };
      })
    },

    // The placement tiers (#114): the 100% reference (null is the max points) and the 1st and 2nd place cutoffs.
    // Open Results screens reload them.
    '/api/events/:id/results/tiers': {
      PUT: route(eventRole(...MANAGER_ROLES), json(Tiers), async ({ event, body }) => {
        await saveResultsTiers(event.id, body);
        wsServer.resultsChanged(event.id);

        return { tiers: body };
      })
    },

    // A team's point deduction (#108): set or changed (PUT), or cleared (DELETE), by an owner or admin, recorded in
    // the audit log (old → new). Open Results screens reload.
    '/api/events/:id/results/teams/:teamId/deduction': {
      PUT: route(eventRole(...MANAGER_ROLES), json(Deduction), async ({ event, user, params, body }) => {
        return await changeDeduction(event, user, params.teamId ?? '', body.points);
      }),
      DELETE: route(eventRole(...MANAGER_ROLES), async ({ event, user, params }) => {
        return await changeDeduction(event, user, params.teamId ?? '', null);
      })
    },

    '/api/events/:id/results/raw': {
      GET: route(eventRole(...MANAGER_ROLES), async ({ event }) => ({ answers: await getAnswerExport(event.id) }))
    }
  };
};
