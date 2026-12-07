// Languages' colors (#8). Needs a local database (src/server/testing/localDatabase.ts).
import { LANGUAGE_COLORS } from '@/languageColors';
import { addLanguage, listLanguages, setLanguageColor } from '@/server/services/languages';
import { hasLocalDatabase } from '@/server/testing/localDatabase';
import { afterEach, describe, expect, test } from 'bun:test';
import { sql } from 'bun';

const events: string[] = [];

afterEach(async () => {
  for (const eventId of events.splice(0)) {
    await sql`DELETE FROM events WHERE id = ${eventId}`;
  }
});

async function makeEvent() {
  const eventId = `test-languages-${Bun.randomUUIDv7()}`;
  events.push(eventId);
  await sql`INSERT INTO events (id, name) VALUES (${eventId}, 'Languages test')`;
  return eventId;
}

describe.skipIf(!hasLocalDatabase)('language colors', () => {
  test('a new language gets the first color the event isn’t using, or the one asked for', async () => {
    const eventId = await makeEvent();

    expect((await addLanguage(eventId, 'en', 'English')).color).toBe(LANGUAGE_COLORS[0]);
    expect((await addLanguage(eventId, 'es', 'Español', LANGUAGE_COLORS[1])).color).toBe(LANGUAGE_COLORS[1]);
    expect((await addLanguage(eventId, 'fr', 'Français')).color).toBe(LANGUAGE_COLORS[2]);
  });

  test('two added at once get different colors', async () => {
    const eventId = await makeEvent();
    const [a, b] = await Promise.all([addLanguage(eventId, 'en', 'English'), addLanguage(eventId, 'es', 'Español')]);

    expect(a.color).not.toBe(b.color);
  });

  test('setLanguageColor changes only the event’s own language', async () => {
    const eventId = await makeEvent();
    const other = await makeEvent();
    const { id } = await addLanguage(eventId, 'en', 'English');

    expect(await setLanguageColor(other, id, '#000000')).toBe(false);
    expect(await setLanguageColor(eventId, id, '#123456')).toBe(true);
    expect((await listLanguages(eventId)).map((language) => language.color)).toEqual(['#123456']);
  });
});
