// Slides among the questions (#25), edited on the Questions page. Adding, deleting and moving one follow the
// questions' freeze (#95); its text, type and countdown can change any time. Every change tells the live run.
import { eventRole, json, type EventRoleAdds } from '@/server/http/middleware';
import { badRequest, locked, middleware, notFound, route } from '@/server/http/route';
import { NextToSlide } from '@/server/routes/questions';
import { MANAGER_ROLES } from '@/server/services/permissions';
import { structureLock, structureRefusal } from '@/server/services/questionFreeze';
import {
  addSlide,
  addSlideNextTo,
  deleteSlide,
  getSlide,
  moveToSlide,
  updateSlide,
  type SlideRow
} from '@/server/services/slides';
import type { Routes } from '@/server/types';
import { MAX_PAUSE_SECONDS } from '@/types';
import type { WebSocketServer } from '@/server/webSocket';
import { z } from 'zod';

const type = z.enum(['slide', 'pause'], { error: 'type must be slide or pause' });
const content = z.string({ error: 'content must be a string' }).trim().min(1, 'A slide needs some text.');
const seconds = z
  .number({ error: 'seconds must be a number' })
  .int('seconds must be a whole number')
  .min(0, 'seconds can’t be negative')
  .max(MAX_PAUSE_SECONDS, 'A pause slide counts down 99:59 at most.');
// The number of the question the slide comes right before; null (or past the last question): the end.
const beforeQuestion = z.number({ error: 'beforeQuestion must be a question number' }).int().positive().nullable();

const NewSlide = z.object({
  type,
  content,
  seconds: seconds.default(0),
  beforeQuestion: beforeQuestion.default(null),
  // Ahead of the slides already there (#102).
  first: z.boolean({ error: 'first must be true or false' }).optional(),
  // Right above or below another slide (#102), instead of beforeQuestion.
  nextToSlide: NextToSlide.optional()
});
const SlideChange = z.object({
  type: type.optional(),
  content: content.optional(),
  seconds: seconds.optional(),
  beforeQuestion: beforeQuestion.optional(),
  // Into the place of another slide (typing "s3" in its #), instead of beforeQuestion.
  toSlide: z.string({ error: 'toSlide must be a slide id' }).optional()
});

async function checkStructure(eventId: string) {
  const refusal = structureRefusal(await structureLock(eventId));

  if (refusal) {
    throw locked(refusal, { frozen: true });
  }
}

// Loads the slide in :slideId (404 if missing), then checks the user manages its event.
const slideManagers = () =>
  middleware<EventRoleAdds & { slide: SlideRow }>(async (ctx, next) => {
    const slide = await getSlide(ctx.params.slideId ?? '');

    if (!slide) {
      throw notFound('Slide not found');
    }

    Object.assign(ctx, { slide });

    return eventRole(...MANAGER_ROLES, { eventId: () => slide.event_id })(ctx, next);
  });

export function createSlidesRoutes(wsServer: WebSocketServer): Routes {
  return {
    '/api/events/:eventId/slides': {
      POST: route(eventRole(...MANAGER_ROLES), json(NewSlide), async ({ event, body }) => {
        await checkStructure(event.id);

        const id = body.nextToSlide
          ? await addSlideNextTo(event.id, body, body.nextToSlide)
          : await addSlide(event.id, body);

        if (!id) {
          throw badRequest('There’s no such slide');
        }

        wsServer.slidesChanged(event.id);

        return { slideId: id };
      })
    },

    '/api/slides/:slideId': {
      PATCH: route(slideManagers(), json(SlideChange), async ({ slide, body }) => {
        const { toSlide, ...changes } = body;

        if (changes.beforeQuestion !== undefined || toSlide !== undefined) {
          await checkStructure(slide.event_id);
        }

        if (toSlide !== undefined && !(await moveToSlide(slide.event_id, { kind: 'slide', id: slide.id }, toSlide))) {
          throw badRequest('There’s no such slide');
        }

        await updateSlide(slide, changes);

        wsServer.slidesChanged(slide.event_id);

        return {};
      }),

      DELETE: route(slideManagers(), async ({ slide }) => {
        await checkStructure(slide.event_id);
        await deleteSlide(slide);

        wsServer.slidesChanged(slide.event_id);

        return {};
      })
    }
  };
}
