import { eventRole, json, questionsUnlocked } from '@/server/http/middleware';
import { badRequest, route } from '@/server/http/route';
import {
  addLanguage,
  deleteLanguage,
  findLanguageByCode,
  listLanguagesWithDates,
  setLanguageColor,
  updateLanguage
} from '@/server/services/languages';
import { MANAGER_ROLES } from '@/server/services/permissions';
import { questionsLocked } from '@/server/services/runs';
import { listTeams } from '@/server/services/teams';
import type { Routes } from '@/server/types';
import type { WebSocketServer } from '@/server/webSocket';
import { parseColor } from '@/languageColors';
import { z } from 'zod';

// `#rrggbb`, or `#rgb`; saved as `#rrggbb` (#8).
const Color = z
  .string({ error: 'Choose a color' })
  .transform((text, ctx) => parseColor(text) ?? (ctx.addIssue({ code: 'custom', message: 'Not a color' }), z.NEVER));
const NewLanguage = z.object({
  code: z.string({ error: 'Language code is required' }).trim().min(1, 'Language code is required'),
  name: z.string({ error: 'Language name is required' }).trim().min(1, 'Language name is required'),
  color: Color.optional()
});
const LanguageChange = NewLanguage.omit({ color: true }).extend({ id: z.string({ error: 'Language not found' }) });
const ColorChange = z.object({ id: z.string({ error: 'Language not found' }), color: Color });
const LanguageId = z.object({ id: z.string({ error: 'Language not found' }) });

const managers = () => eventRole(...MANAGER_ROLES);

export const createLanguagesRoutes = (wsServer: WebSocketServer): Routes => ({
  '/api/events/:id/languages': {
    GET: route(managers(), async ({ event }) => ({
      eventName: event.name,
      questionsLocked: await questionsLocked(event.id),
      languages: await listLanguagesWithDates(event.id)
    })),

    POST: route(managers(), questionsUnlocked(), json(NewLanguage), async ({ event, body }) => {
      if (await findLanguageByCode(event.id, body.code)) {
        throw badRequest('A language with this code already exists');
      }

      return await addLanguage(event.id, body.code, body.name, body.color);
    }),

    PATCH: route(managers(), questionsUnlocked(), json(LanguageChange), async ({ event, body }) => {
      const sameCode = await findLanguageByCode(event.id, body.code);

      if (sameCode && sameCode !== body.id) {
        throw badRequest('A language with this code already exists');
      }

      if (!(await updateLanguage(event.id, body.id, body.code, body.name))) {
        throw badRequest('Language not found');
      }

      return {};
    }),

    DELETE: route(managers(), questionsUnlocked(), json(LanguageId), async ({ event, body }) => {
      // Teams can't be left without a language, so say which ones to move first.
      const teams = (await listTeams(event.id)).filter((team) => team.language_id === body.id);

      if (teams.length > 0) {
        const names = teams.map((team) => team.name).join(', ');
        throw badRequest(
          `${teams.length === 1 ? 'Team' : 'Teams'} ${names} ${teams.length === 1 ? 'uses' : 'use'} this language. ` +
            `Give ${teams.length === 1 ? 'it' : 'them'} another language first.`
        );
      }

      await deleteLanguage(event.id, body.id);
      return {};
    })
  },

  // Only the color, so it can change while the event runs (#8).
  '/api/events/:id/languages/color': {
    PATCH: route(managers(), json(ColorChange), async ({ event, body }) => {
      if (!(await setLanguageColor(event.id, body.id, body.color))) {
        throw badRequest('Language not found');
      }

      await wsServer.reloadLanguages(event.id);
      return {};
    })
  }
});
