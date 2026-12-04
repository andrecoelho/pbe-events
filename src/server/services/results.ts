import { sql } from 'bun';
import { DEFAULT_TIERS, type ResultsTiers } from '@/resultsTiers';

// The most points a team can score in the event.
export async function getMaxPoints(eventId: string) {
  const rows: { total: number }[] = await sql`
    SELECT COALESCE(SUM(max_points), 0) AS total FROM questions WHERE event_id = ${eventId}
  `;

  return rows[0]?.total || 0;
}

// How many questions have answers no person has graded yet (#106): until it's 0 the results aren't final.
export async function countQuestionsBeingGraded(eventId: string) {
  const rows: { count: number }[] = await sql`
    SELECT count(DISTINCT a.question_id)::int AS count
    FROM answers a
    JOIN questions q ON q.id = a.question_id
    WHERE q.event_id = ${eventId} AND a.graded_at IS NULL
  `;

  return rows[0]?.count ?? 0;
}

// Each team's total, counting a judge's points over the automatic ones, and its counted time away (#97, ms).
export async function getTeamScores(eventId: string) {
  const rows: {
    id: string;
    number: number;
    name: string;
    language_id: string;
    language_name: string;
    total_points: number;
    away_ms: number;
  }[] = await sql`
    SELECT
      t.id,
      t.number,
      t.name,
      t.language_id,
      l.name AS language_name,
      COALESCE(SUM(COALESCE(a.points_awarded, a.auto_points_awarded, 0)), 0) AS total_points,
      COALESCE((SELECT away_ms FROM team_away WHERE team_id = t.id), 0)::float8 AS away_ms
    FROM teams t
    LEFT JOIN languages l ON l.id = t.language_id
    LEFT JOIN answers a ON a.team_id = t.id
    LEFT JOIN questions q ON q.id = a.question_id AND q.event_id = ${eventId}
    WHERE t.event_id = ${eventId}
    GROUP BY t.id, t.number, t.name, t.language_id, l.name
    ORDER BY t.number ASC
  `;

  return rows;
}

// Every answer with its points, for the CSV export.
export async function getAnswerExport(eventId: string) {
  const rows: {
    question_number: number;
    team_number: number;
    team_name: string;
    language_name: string;
    answer: string;
    points: number;
  }[] = await sql`
    SELECT
      q.number AS question_number,
      t.number AS team_number,
      t.name AS team_name,
      l.name AS language_name,
      a.answer,
      COALESCE(a.points_awarded, a.auto_points_awarded, 0) AS points
    FROM answers a
    JOIN questions q ON q.id = a.question_id
    JOIN teams t ON t.id = a.team_id
    LEFT JOIN languages l ON l.id = t.language_id
    WHERE q.event_id = ${eventId}
    ORDER BY q.number, t.number
  `;

  return rows;
}

// The Results page's placement tiers (#114).
export async function getResultsTiers(eventId: string): Promise<ResultsTiers> {
  const rows: { results_reference: number | null; first_place_percent: number; second_place_percent: number }[] =
    await sql`
      SELECT results_reference, first_place_percent, second_place_percent FROM events WHERE id = ${eventId}
    `;
  const row = rows[0];

  return row
    ? {
        reference: row.results_reference,
        firstPlacePercent: row.first_place_percent,
        secondPlacePercent: row.second_place_percent
      }
    : DEFAULT_TIERS;
}

export async function saveResultsTiers(eventId: string, tiers: ResultsTiers) {
  await sql`
    UPDATE events
    SET results_reference = ${tiers.reference},
        first_place_percent = ${tiers.firstPlacePercent},
        second_place_percent = ${tiers.secondPlacePercent}
    WHERE id = ${eventId}
  `;
}
