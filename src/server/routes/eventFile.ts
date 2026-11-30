import { eventRole, questionsUnlocked } from '@/server/http/middleware';
import { badRequest, route } from '@/server/http/route';
import {
  encodeEventFile,
  EventFileError,
  parseEventFile,
  sectionCounts,
  SECTIONS,
  toSafeFilename,
  type SectionName
} from '@/server/eventFile';
import { getEventFileData, importEventFile } from '@/server/services/eventFile';
import { MANAGER_ROLES } from '@/server/services/permissions';
import { resetAnswers } from '@/server/services/runs';
import type { Routes } from '@/server/types';
import type { WebSocketServer } from '@/server/webSocket';
import { z } from 'zod';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const TeamLanguages = z.record(z.string(), z.string());

// A comma-separated list of section names (`languages,questions`); every section when left out.
function parseSections(value: FormDataEntryValue | string | null): SectionName[] {
  if (typeof value !== 'string' || value.trim() === '') {
    return [...SECTIONS];
  }

  const names = value.split(',').map((name) => name.trim().toLowerCase());
  const unknown = names.filter((name) => !(SECTIONS as readonly string[]).includes(name));

  if (unknown.length > 0) {
    throw badRequest(`Unknown section ${unknown.join(', ')}. The sections are ${SECTIONS.join(', ')}.`);
  }

  return names as SectionName[];
}

function parseTeamLanguages(value: FormDataEntryValue | null) {
  if (typeof value !== 'string' || value === '') {
    return undefined;
  }

  try {
    return TeamLanguages.parse(JSON.parse(value));
  } catch {
    throw badRequest('teamLanguages must be a JSON object of team id to language code.');
  }
}

const managers = () => eventRole(...MANAGER_ROLES);

export function createEventFileRoutes(wsServer: WebSocketServer): Routes {
  return {
    // Imports an event file (multipart form: `file`, and optionally `sections`, `replace`, `teamLanguages` and
    // `dryRun`; see docs/QUESTIONS_IMPORT_API.md). Answers with what was, or with `dryRun` would be, imported.
    '/api/events/:eventId/import': {
      POST: route(managers(), async ({ event, user, req }) => {
        const form = await req.formData();
        const upload = form.get('file');

        if (!upload || !(upload instanceof File)) {
          throw badRequest('Choose an event file to import.');
        }

        if (!/\.(csv|tsv|txt)$/i.test(upload.name)) {
          throw badRequest('Choose an event file ending in .csv or .tsv.');
        }

        if (upload.size > MAX_FILE_BYTES) {
          throw badRequest('The file is over 5 MB. Is it the right file?');
        }

        let parsed: ReturnType<typeof parseEventFile>;

        try {
          parsed = parseEventFile(await upload.text());
        } catch (error) {
          if (error instanceof EventFileError) {
            throw badRequest(error.message);
          }

          throw error;
        }

        const summary = await importEventFile(event.id, user.id, parsed.file, {
          sections: parseSections(form.get('sections')),
          replace: form.get('replace') === 'true',
          teamLanguages: parseTeamLanguages(form.get('teamLanguages')),
          dryRun: form.get('dryRun') === 'true'
        });

        // Open run screens hold the old questions, teams and languages: reconnecting loads the new ones.
        if (summary.saved && summary.sections.some((name) => name !== 'permissions')) {
          wsServer.resetEvent(event.id);
        }

        return { found: sectionCounts(parsed.file), warnings: parsed.warnings, summary };
      })
    },

    // The event file with the given sections (`?sections=languages,questions`, every section by default), as
    // CSV or, with `?format=tsv`, TSV.
    '/api/events/:eventId/export': {
      GET: route(managers(), async ({ event, req }) => {
        const params = new URL(req.url).searchParams;
        const sections = parseSections(params.get('sections'));
        const tsv = params.get('format') === 'tsv';
        const data = await getEventFileData(event.id, sections);

        return new Response(encodeEventFile(data, tsv ? '\t' : ','), {
          headers: {
            'Content-Type': tsv ? 'text/tab-separated-values; charset=utf-8' : 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="${toSafeFilename(event.name) || 'event'}.${tsv ? 'tsv' : 'csv'}"`
          }
        });
      })
    },

    // Erases the event's answers and grades so an import can go ahead. Refused while the run is in progress.
    '/api/events/:eventId/answers/reset': {
      POST: route(managers(), questionsUnlocked(), async ({ event }) => {
        const erased = await resetAnswers(event.id);

        wsServer.resetEvent(event.id);

        return { erased };
      })
    }
  };
}
