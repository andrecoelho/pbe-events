// The announcement banner (#62) against a real database. Needs a local database (src/server/testing/localDatabase.ts).
// It clears the local announcement when done.
import {
  clearAnnouncement,
  currentAnnouncement,
  getAnnouncement,
  saveAnnouncement
} from '@/server/services/announcement';
import { afterAll, describe, expect, test } from 'bun:test';
import { sql } from 'bun';
import { hasLocalDatabase } from '@/server/testing/localDatabase';

afterAll(async () => {
  if (hasLocalDatabase) {
    await clearAnnouncement();
  }
});

describe.skipIf(!hasLocalDatabase)('announcement', () => {
  test('saved, replaced, hidden once its time is up, and cleared, with the cache following each change', async () => {
    await clearAnnouncement();
    expect(await currentAnnouncement()).toBeNull();

    await saveAnnouncement({ message: 'First', level: 'info', endsAt: null }, 'test');
    expect(await currentAnnouncement()).toMatchObject({ message: 'First', level: 'info', endsAt: null });

    const later = new Date(Date.now() + 3600_000).toISOString();

    await saveAnnouncement({ message: 'Second', level: 'warning', endsAt: later }, 'test');
    expect(await currentAnnouncement()).toMatchObject({ message: 'Second', level: 'warning', endsAt: later });
    expect((await sql`SELECT count(*)::int AS n FROM announcement`)[0].n).toBe(1);

    await saveAnnouncement(
      { message: 'Past', level: 'info', endsAt: new Date(Date.now() - 1000).toISOString() },
      'test'
    );
    expect(await currentAnnouncement()).toBeNull();
    expect((await getAnnouncement())?.message).toBe('Past');

    await clearAnnouncement();
    expect(await getAnnouncement()).toBeNull();
  });
});
