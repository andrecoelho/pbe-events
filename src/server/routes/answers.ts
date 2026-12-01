import { eventRole } from '@/server/http/middleware';
import { route } from '@/server/http/route';
import { getQuestionsWithAnswers } from '@/server/services/answers';
import { ALL_ROLES, MANAGER_ROLES } from '@/server/services/permissions';
import type { Routes } from '@/server/types';

export const answersRoutes: Routes = {
  '/api/events/:id/answers': {
    GET: route(eventRole(...ALL_ROLES), async ({ event }) => ({
      eventName: event.name,
      // Owners and admins may clear a question's grades on the Grade page (#96); judges don't see it.
      canClearGrades: MANAGER_ROLES.includes(event.role_id),
      questions: await getQuestionsWithAnswers(event.id)
    }))
  }
};
