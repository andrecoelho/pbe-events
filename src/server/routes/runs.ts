import { eventRole, questionsUnlocked } from '@/server/http/middleware';
import { notFound, route } from '@/server/http/route';
import { getQuestionsWithAnswers } from '@/server/services/answers';
import { getLanguagesByCode } from '@/server/services/languages';
import { MANAGER_ROLES } from '@/server/services/permissions';
import { getRun, unlockAllQuestions } from '@/server/services/runs';
import { listSlides } from '@/server/services/slides';
import type { Routes } from '@/server/types';
import type { WebSocketServer } from '@/server/webSocket';

export function createRunsRoutes(wsServer: WebSocketServer): Routes {
  return {
    // Everything the run screen needs to start: the run, questions with answers, slides and languages.
    '/api/events/:eventId/run': {
      GET: route(eventRole(...MANAGER_ROLES), async ({ event }) => {
        const run = await getRun(event.id);

        if (!run) {
          throw notFound('This event has no run record, so it can’t be run. Ask an administrator to check it.');
        }

        const [questions, slides, languages] = await Promise.all([
          getQuestionsWithAnswers(event.id),
          listSlides(event.id),
          getLanguagesByCode(event.id)
        ]);

        return {
          eventName: event.name,
          titleRemarks: event.title_remarks,
          run: { status: run.status, gracePeriod: run.grace_period, activeItem: run.active_item },
          questions,
          slides,
          languages
        };
      })
    },

    // Unlocks every question and clears its graded mark, keeping the answers, so another group can answer (#26).
    // Refused while the run is in progress. Open pages reconnect and load the unlocked questions.
    '/api/events/:eventId/questions/unlock': {
      POST: route(eventRole(...MANAGER_ROLES), questionsUnlocked(), async ({ event }) => {
        const unlocked = await unlockAllQuestions(event.id);

        wsServer.resetEvent(event.id);

        return { unlocked };
      })
    }
  };
}
