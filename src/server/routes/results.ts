import { MAX_CUTOFF, MIN_CUTOFF } from '@/resultsTiers';
import { eventRole, json } from '@/server/http/middleware';
import { route } from '@/server/http/route';
import { MANAGER_ROLES } from '@/server/services/permissions';
import {
  countQuestionsBeingGraded,
  getAnswerExport,
  getMaxPoints,
  getResultsTiers,
  getTeamScores,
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

export const createResultsRoutes = (wsServer: WebSocketServer): Routes => ({
  '/api/events/:id/results': {
    GET: route(eventRole(...MANAGER_ROLES), async ({ event }) => {
      const [maxPoints, teams, questionsBeingGraded, run, tiers] = await Promise.all([
        getMaxPoints(event.id),
        getTeamScores(event.id),
        countQuestionsBeingGraded(event.id),
        getRun(event.id),
        getResultsTiers(event.id)
      ]);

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
      wsServer.resultsTiersChanged(event.id);

      return { tiers: body };
    })
  },

  '/api/events/:id/results/raw': {
    GET: route(eventRole(...MANAGER_ROLES), async ({ event }) => ({ answers: await getAnswerExport(event.id) }))
  }
});
