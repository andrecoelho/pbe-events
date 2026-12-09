// What events have so far, for the event home page (#69) and the event list's hint (#71).
import type { EventCounts, RunProgress, RunStatus } from '@/types';
import { sql } from 'bun';

export interface EventCountsWithStatus {
  counts: EventCounts;
  runStatus: RunStatus;
  progress: RunProgress;
}

interface Row {
  id: string;
  languages: number;
  questions: number;
  questions_missing_translations: number;
  questions_with_blank_problems: number;
  teams: number;
  teams_joined: number;
  slides: number;
  judges: number;
  run_status: RunStatus;
  questions_graded: number;
  current_question: number | null;
}

// Each event's counts and run status, by event id. Events that don't exist are left out.
export async function getEventCountsFor(eventIds: string[]): Promise<Map<string, EventCountsWithStatus>> {
  if (eventIds.length === 0) {
    return new Map();
  }

  const rows: Row[] = await sql`
    SELECT
      e.id,
      (SELECT count(*)::int FROM languages WHERE event_id = e.id) AS languages,
      (SELECT count(*)::int FROM questions WHERE event_id = e.id) AS questions,
      (
        SELECT count(*)::int FROM questions q
        WHERE q.event_id = e.id
          AND EXISTS (
            SELECT 1 FROM languages l
            WHERE l.event_id = q.event_id
              AND NOT EXISTS (SELECT 1 FROM translations t WHERE t.question_id = q.id AND t.language_id = l.id)
          )
      ) AS questions_missing_translations,
      -- The rules in src/fillInTheBlank.ts: each translation has blanks (2+ underscores) and one answer part per
      -- blank (split on '|' if it has one, else on commas; one blank, one part), and every language has the same
      -- number of blanks.
      (
        SELECT count(*)::int FROM (
          SELECT q.id
          FROM questions q
          JOIN translations t ON t.question_id = q.id
          WHERE q.event_id = e.id AND q.type = 'FB' AND trim(t.prompt) <> ''
          GROUP BY q.id
          HAVING bool_or(
              regexp_count(t.prompt, '_{2,}') = 0
              OR regexp_count(t.prompt, '_{2,}')
                <> CASE
                  WHEN trim(t.answer) = '' THEN 0
                  WHEN position('|' IN t.answer) > 0 THEN cardinality(string_to_array(t.answer, '|'))
                  WHEN regexp_count(t.prompt, '_{2,}') <= 1 THEN 1
                  ELSE cardinality(string_to_array(t.answer, ','))
                END
            )
            OR count(DISTINCT regexp_count(t.prompt, '_{2,}')) > 1
        ) problems
      ) AS questions_with_blank_problems,
      (SELECT count(*)::int FROM teams WHERE event_id = e.id) AS teams,
      (SELECT count(*)::int FROM teams WHERE event_id = e.id AND device_token_hash IS NOT NULL) AS teams_joined,
      (SELECT count(*)::int FROM slides WHERE event_id = e.id) AS slides,
      (SELECT count(*)::int FROM permissions WHERE event_id = e.id AND role_id = 'judge') AS judges,
      coalesce((SELECT status FROM runs WHERE event_id = e.id), 'not_started') AS run_status,
      (
        SELECT count(*)::int FROM questions q
        WHERE q.event_id = e.id
          AND EXISTS (SELECT 1 FROM answers WHERE question_id = q.id)
          AND NOT EXISTS (SELECT 1 FROM answers WHERE question_id = q.id AND graded_at IS NULL)
      ) AS questions_graded,
      (
        SELECT (active_item->>'number')::int FROM runs
        WHERE event_id = e.id AND active_item->>'type' = 'question'
      ) AS current_question
    FROM events e
    WHERE e.id IN ${sql(eventIds)}
  `;

  return new Map(
    rows.map((row) => [
      row.id,
      {
        counts: {
          languages: row.languages,
          questions: row.questions,
          questionsMissingTranslations: row.questions_missing_translations,
          questionsWithBlankProblems: row.questions_with_blank_problems,
          teams: row.teams,
          teamsJoined: row.teams_joined,
          slides: row.slides,
          judges: row.judges
        },
        runStatus: row.run_status,
        progress: {
          questions: row.questions,
          currentQuestion: row.current_question,
          questionsGraded: row.questions_graded
        }
      }
    ])
  );
}

export async function getEventCounts(eventId: string): Promise<EventCountsWithStatus> {
  const counts = (await getEventCountsFor([eventId])).get(eventId);

  if (!counts) {
    throw new Error(`Event ${eventId} not found`);
  }

  return counts;
}
