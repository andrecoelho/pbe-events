import { nextLanguageColor } from '@/languageColors';
import { syncBlankPoints } from '@/server/services/questions';
import { sql } from 'bun';

export interface Language {
  id: string;
  code: string;
  name: string;
  color: string;
}

export async function listLanguages(eventId: string): Promise<Language[]> {
  return await sql`SELECT id, code, name, color FROM languages WHERE event_id = ${eventId} ORDER BY code`;
}

// Keyed by language code, the shape the run screens use.
export async function getLanguagesByCode(eventId: string): Promise<Record<string, Language>> {
  const languages = await listLanguages(eventId);

  return Object.fromEntries(languages.map((language) => [language.code, language]));
}

// The event's languages with their timestamps, for the languages page.
export async function listLanguagesWithDates(eventId: string) {
  const rows: (Language & { event_id: string; created_at: Date })[] = await sql`
    SELECT id, code, name, color, event_id, created_at FROM languages WHERE event_id = ${eventId} ORDER BY code
  `;

  return rows;
}

// The id of the event's language with this code, if any.
export async function findLanguageByCode(eventId: string, code: string) {
  const rows: { id: string }[] = await sql`SELECT id FROM languages WHERE event_id = ${eventId} AND code = ${code}`;

  return rows[0]?.id ?? null;
}

export async function getLanguage(eventId: string, languageId: string): Promise<Language | null> {
  const rows: Language[] = await sql`
    SELECT id, code, name, color FROM languages WHERE id = ${languageId} AND event_id = ${eventId}
  `;

  return rows[0] ?? null;
}

// Without a color, the language gets the first one the event isn't using (#8).
export async function addLanguage(eventId: string, code: string, name: string, color?: string) {
  const id = Bun.randomUUIDv7();

  return await sql.begin(async (tx) => {
    // Locks the event, so two languages added at once don't take the same color.
    await tx`SELECT 1 FROM events WHERE id = ${eventId} FOR UPDATE`;
    const used: { color: string }[] = await tx`SELECT color FROM languages WHERE event_id = ${eventId}`;
    const chosen = color ?? nextLanguageColor(used.map((language) => language.color));

    await tx`
      INSERT INTO languages (id, event_id, code, name, color) VALUES (${id}, ${eventId}, ${code}, ${name}, ${chosen})
    `;

    return { id, color: chosen };
  });
}

// Only touches the language if it belongs to the event. Returns whether it did.
export async function updateLanguage(eventId: string, languageId: string, code: string, name: string) {
  const rows = await sql`
    UPDATE languages SET code = ${code}, name = ${name} WHERE id = ${languageId} AND event_id = ${eventId} RETURNING id
  `;

  return rows.length > 0;
}

// A language's color changes even while the event runs: it changes no question or answer. Returns whether it did.
export async function setLanguageColor(eventId: string, languageId: string, color: string) {
  const rows = await sql`
    UPDATE languages SET color = ${color} WHERE id = ${languageId} AND event_id = ${eventId} RETURNING id
  `;

  return rows.length > 0;
}

// Its translations go with it, so the event's Fill in the blank points are recounted (#63).
export async function deleteLanguage(eventId: string, languageId: string) {
  await sql.begin(async (tx) => {
    await tx`DELETE FROM languages WHERE id = ${languageId} AND event_id = ${eventId}`;
    await syncBlankPoints({ eventId }, tx);
  });
}
