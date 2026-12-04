import { auth, eventRole, questionsUnlocked } from '@/server/http/middleware';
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
import { getEventFileData, importEventFile, importNewEvent } from '@/server/services/eventFile';
import { MANAGER_ROLES } from '@/server/services/permissions';
import { logAwayReset } from '@/server/services/audit';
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

const EventName = z.string().trim().min(1, 'Enter a name for the event.').max(200, 'Shorten the event name.');

// The form's `file`, parsed.
async function readEventFile(form: FormData) {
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

  try {
    return parseEventFile(await upload.text());
  } catch (error) {
    if (error instanceof EventFileError) {
      throw badRequest(error.message);
    }

    throw error;
  }
}

export function createEventFileRoutes(wsServer: WebSocketServer): Routes {
  return {
    // Creates an event from an event file, with the user as its owner (multipart form: `file`, `name`, and
    // optionally `sections` and `dryRun`). `name` defaults to the file's Event name; a dry run doesn't need one.
    // Answers like the import below, plus the new event (null on a dry run) and the file's own event name.
    '/api/events/import': {
      POST: route(auth(), async ({ user, req }) => {
        const form = await req.formData();
        const parsed = await readEventFile(form);
        const dryRun = form.get('dryRun') === 'true';
        const fileName = parsed.file.event?.name ?? '';
        const given = form.get('name');
        const nameInput = typeof given === 'string' && given.trim() !== '' ? given : fileName;
        const name = EventName.safeParse(nameInput);

        if (!name.success && !dryRun) {
          throw badRequest(name.error.issues[0]!.message);
        }

        const { eventId, summary } = await importNewEvent(user.id, name.data ?? 'New event', parsed.file, {
          sections: parseSections(form.get('sections')),
          dryRun
        });

        return {
          found: sectionCounts(parsed.file),
          warnings: parsed.warnings,
          summary,
          fileEventName: fileName,
          event: eventId ? { id: eventId, name: name.data!, roleId: 'owner' as const } : null
        };
      })
    },

    // Imports an event file (multipart form: `file`, and optionally `sections`, `replace`, `teamLanguages` and
    // `dryRun`; see docs/QUESTIONS_IMPORT_API.md). Answers with what was, or with `dryRun` would be, imported.
    '/api/events/:eventId/import': {
      POST: route(managers(), async ({ event, user, req }) => {
        const form = await req.formData();
        const parsed = await readEventFile(form);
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
      POST: route(managers(), questionsUnlocked(), async ({ event, user }) => {
        const { erased, awayReset } = await resetAnswers(event.id);

        wsServer.resetEvent(event.id);
        await logAwayReset(user, event, 'erase_answers', awayReset);

        return { erased };
      })
    }
  };
}
