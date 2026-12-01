import { eventRole } from '@/server/http/middleware';
import { route } from '@/server/http/route';
import { MANAGER_ROLES } from '@/server/services/permissions';
import { countQuestionsBeingGraded, getAnswerExport, getMaxPoints, getTeamScores } from '@/server/services/results';
import { getRun } from '@/server/services/runs';
import type { Routes } from '@/server/types';

export const resultsRoutes: Routes = {
  '/api/events/:id/results': {
    GET: route(eventRole(...MANAGER_ROLES), async ({ event }) => {
      const [maxPoints, teams, questionsBeingGraded, run] = await Promise.all([
        getMaxPoints(event.id),
        getTeamScores(event.id),
        countQuestionsBeingGraded(event.id),
        getRun(event.id)
      ]);

      // The results are final once every answer is graded (#106). The time away column shows with away detection
      // on (#97), or once a team has some.
      const awayDetection = run?.settings.awayDetection ?? false;

      return { eventName: event.name, maxPoints, teams, questionsBeingGraded, awayDetection };
    })
  },

  '/api/events/:id/results/raw': {
    GET: route(eventRole(...MANAGER_ROLES), async ({ event }) => ({ answers: await getAnswerExport(event.id) }))
  }
};
