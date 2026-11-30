import { eventRole, json } from '@/server/http/middleware';
import { badRequest, notFound, route } from '@/server/http/route';
import { getLanguage, listLanguages } from '@/server/services/languages';
import { MANAGER_ROLES } from '@/server/services/permissions';
import { addTeam, deleteTeam, findTeamByName, listTeams, saveTeams, updateTeam } from '@/server/services/teams';
import type { Routes } from '@/server/types';
import type { WebSocketServer } from '@/server/webSocket';
import { z } from 'zod';

const NewTeam = z.object({
  name: z.string({ error: 'Team name is required' }).trim(),
  languageId: z.string({ error: 'Language is required' }).min(1, 'Language is required')
});
const TeamChange = NewTeam.extend({
  id: z.string({ error: 'Team not found' }),
  number: z.number({ error: 'Team number is required' }).int().positive('Team number must be positive')
});
const TeamId = z.object({ id: z.string({ error: 'Team not found' }) });
const TeamBatch = z.object({
  teams: z
    .array(
      z.object({
        id: z.string().optional(),
        name: z.string().trim().optional(),
        languageId: z.string().optional()
      })
    )
    .min(1, 'Nothing to save')
    .max(500, 'Paste at most 500 teams at once')
});

const managers = () => eventRole(...MANAGER_ROLES);

// The checks shared by adding and editing a team, in the order the old routes made them.
async function checkTeam(eventId: string, team: { name: string; languageId: string }, teamId?: string) {
  const language = await getLanguage(eventId, team.languageId);

  if (!language) {
    throw badRequest('Choose one of the event’s languages for the team.');
  }

  if (!team.name) {
    throw badRequest('Team name is required');
  }

  const sameName = await findTeamByName(eventId, team.name);

  if (sameName && sameName !== teamId) {
    throw badRequest('A team with this name already exists');
  }

  return language;
}

// wsServer: a new code or a released device reaches an open Run screen and the team's device.
export const createTeamsRoutes = (wsServer: WebSocketServer): Routes => ({
  '/api/events/:id/teams': {
    GET: route(managers(), async ({ event }) => {
      const [teams, languages] = await Promise.all([listTeams(event.id), listLanguages(event.id)]);

      return { eventName: event.name, teams, languages };
    }),

    POST: route(managers(), json(NewTeam), async ({ event, body }) => {
      const language = await checkTeam(event.id, body);
      const team = await addTeam(event.id, body.name, body.languageId);

      return { ...team, languageId: language.id, languageName: language.name };
    }),

    PATCH: route(managers(), json(TeamChange), async ({ event, body }) => {
      await checkTeam(event.id, body, body.id);
      await updateTeam(event.id, body.id, body);

      return {};
    }),

    DELETE: route(managers(), json(TeamId), async ({ event, body }) => {
      if (!(await deleteTeam(event.id, body.id))) {
        throw badRequest('Team not found');
      }

      return {};
    })
  },

  // A block pasted into the teams table (#67): every change saves, or none does. Returns the teams as saved.
  '/api/events/:id/teams/batch': {
    POST: route(managers(), json(TeamBatch), async ({ event, body }) => {
      const [teams, languages] = await Promise.all([listTeams(event.id), listLanguages(event.id)]);
      const languageIds = new Set(languages.map((language) => language.id));
      const names = new Map(teams.map((team) => [team.id, team.name]));

      for (const entry of body.teams) {
        if (entry.id && !names.has(entry.id)) {
          throw badRequest('Team not found');
        }

        if (!entry.id && (!entry.name || !entry.languageId)) {
          throw badRequest('A new team needs a name and a language.');
        }

        if (entry.name === '') {
          throw badRequest('Team name is required');
        }

        if (entry.languageId !== undefined && !languageIds.has(entry.languageId)) {
          throw badRequest('Choose one of the event’s languages for the team.');
        }

        if (entry.name !== undefined) {
          names.set(entry.id ?? Bun.randomUUIDv7(), entry.name);
        }
      }

      const seen = new Set<string>();

      for (const name of names.values()) {
        if (seen.has(name)) {
          throw badRequest(`Two teams would be named “${name}”.`);
        }

        seen.add(name);
      }

      await saveTeams(event.id, body.teams);

      return { teams: await listTeams(event.id) };
    })
  },

  // A new join code, as the Run screen's New code does (#44): the old code and link stop working.
  '/api/events/:id/teams/:teamId/join-code': {
    POST: route(managers(), async ({ event, params: { teamId = '' } }) => {
      const joinCode = await wsServer.renewTeamJoinCode(event.id, teamId);

      if (!joinCode) {
        throw notFound('Team not found');
      }

      return { joinCode };
    })
  },

  // Frees the team for another device, as the Run screen's Release device does (#44).
  '/api/events/:id/teams/:teamId/release': {
    POST: route(managers(), async ({ event, params: { teamId = '' } }) => {
      if (!(await wsServer.releaseDevice(event.id, teamId))) {
        throw notFound('Team not found');
      }

      return {};
    })
  }
});
