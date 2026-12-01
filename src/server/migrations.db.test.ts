// Migrations that move data, run against a throwaway schema of the local database (src/server/testing/localDatabase.ts):
// the migrations before the one under test build the old schema, the test adds rows, then the migration runs.
import { hasLocalDatabase } from '@/server/testing/localDatabase';
import { describe, expect, test } from 'bun:test';
import { sql } from 'bun';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

const migrationsDir = join(import.meta.dir, '../../migrations');

// Runs `check` on one connection whose search path is a new schema holding the migrations before `migration`;
// `before` adds the old rows, then `migration` runs. The schema is dropped afterwards.
async function withMigration(
  migration: string,
  before: (db: Bun.ReservedSQL) => Promise<void>,
  check: (db: Bun.ReservedSQL) => Promise<void>
) {
  const schema = `test_migration_${Bun.randomUUIDv7().replaceAll('-', '')}`;
  const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();
  const db = await sql.reserve();

  try {
    await db.unsafe(`CREATE SCHEMA ${schema}; SET search_path TO ${schema}`);
    // As migrate.ts keeps it (0009 reads it).
    await db`CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`;

    for (const earlier of files.filter((file) => file < migration)) {
      await db.unsafe(await Bun.file(join(migrationsDir, earlier)).text());
    }

    await before(db);
    await db.unsafe(await Bun.file(join(migrationsDir, migration)).text());
    await check(db);
  } finally {
    await db.unsafe(`SET search_path TO public; DROP SCHEMA ${schema} CASCADE`);
    db.release();
  }
}

describe.skipIf(!hasLocalDatabase)('0013_answer_graders (#106)', () => {
  test('carries graded questions and judges’ points over as graded by an unknown person', async () => {
    await withMigration(
      '0013_answer_graders.sql',
      async (db) => {
        await db`INSERT INTO events (id, name) VALUES ('e', 'E')`;
        await db`INSERT INTO languages (id, code, name, event_id) VALUES ('en', 'en', 'English', 'e')`;
        await db`
          INSERT INTO teams (id, number, name, event_id, language_id)
          VALUES ('t1', 1, 'T1', 'e', 'en'), ('t2', 2, 'T2', 'e', 'en')
        `;
        // Question 1 was marked graded; on question 2 a judge gave one team points.
        await db`
          INSERT INTO questions (id, number, type, max_points, seconds, graded, event_id)
          VALUES ('q1', 1, 'P', 2, 30, true, 'e'), ('q2', 2, 'P', 2, 30, false, 'e')
        `;
        await db`
          INSERT INTO translations (id, prompt, answer, language_id, question_id)
          VALUES ('tr1', 'P', 'A', 'en', 'q1'), ('tr2', 'P', 'A', 'en', 'q2')
        `;
        await db`
          INSERT INTO answers (id, answer, question_id, team_id, translation_id, points_awarded, auto_points_awarded,
            updated_at)
          VALUES
            ('a11', 'x', 'q1', 't1', 'tr1', NULL, NULL, '2026-11-01T10:00:00Z'),
            ('a12', 'x', 'q1', 't2', 'tr1', 2, NULL, '2026-11-01T10:01:00Z'),
            ('a21', 'x', 'q2', 't1', 'tr2', 1, NULL, '2026-11-01T10:02:00Z'),
            ('a22', 'x', 'q2', 't2', 'tr2', NULL, 2, '2026-11-01T10:03:00Z')
        `;
      },
      async (db) => {
        const rows: { id: string; graded_by: string | null; graded_at: Date | null }[] = await db`
          SELECT id, graded_by, graded_at FROM answers ORDER BY id
        `;

        expect(rows.map((row) => ({ ...row, graded_at: row.graded_at?.toISOString() ?? null }))).toEqual([
          { id: 'a11', graded_by: null, graded_at: '2026-11-01T10:00:00.000Z' },
          { id: 'a12', graded_by: null, graded_at: '2026-11-01T10:01:00.000Z' },
          { id: 'a21', graded_by: null, graded_at: '2026-11-01T10:02:00.000Z' },
          // Automatic points alone leave it ungraded.
          { id: 'a22', graded_by: null, graded_at: null }
        ]);

        const columns = await db`
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'questions' AND column_name = 'graded'
        `;
        expect(columns).toHaveLength(0);

        // A grader needs a time.
        await db`INSERT INTO users (id, email, password, first_name, last_name) VALUES ('u', 'u@x', 'x', 'U', 'U')`;
        await expect(db`UPDATE answers SET graded_by = 'u' WHERE id = 'a22'`).rejects.toThrow(
          'answers_graded_by_needs_graded_at'
        );
      }
    );
  });
});

describe.skipIf(!hasLocalDatabase)('0014_run_settings (#23)', () => {
  test('moves each run’s grace period into its settings, and new runs start with none set', async () => {
    await withMigration(
      '0014_run_settings.sql',
      async (db) => {
        await db`INSERT INTO events (id, name) VALUES ('e1', 'E1'), ('e2', 'E2'), ('e3', 'E3')`;
        await db`
          INSERT INTO runs (event_id, status, grace_period)
          VALUES ('e1', 'not_started', 7), ('e2', 'completed', 0)
        `;
      },
      async (db) => {
        const rows: { event_id: string; settings: unknown }[] = await db`
          SELECT event_id, settings FROM runs ORDER BY event_id
        `;

        expect(rows).toEqual([
          { event_id: 'e1', settings: { gracePeriod: 7 } },
          { event_id: 'e2', settings: { gracePeriod: 0 } }
        ]);

        const columns = await db`
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'runs' AND column_name = 'grace_period'
        `;
        expect(columns).toHaveLength(0);

        await db`INSERT INTO runs (event_id, status) VALUES ('e3', 'not_started')`;
        expect((await db`SELECT settings FROM runs WHERE event_id = 'e3'`)[0].settings).toEqual({});
      }
    );
  });
});
