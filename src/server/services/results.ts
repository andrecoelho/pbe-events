import { sql } from 'bun';
import { DEFAULT_TIERS, type ResultsTiers } from '@/resultsTiers';
import type { TeamDeduction } from '@/types';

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

// Each team's total, counting a judge's points over the automatic ones, its counted time away (#97, ms) and its
// deduction (#108; the final points are the total minus it).
export async function getTeamScores(eventId: string) {
  const rows: {
    id: string;
    number: number;
    name: string;
    language_id: string;
    language_name: string;
    language_code: string;
    language_color: string;
    total_points: number;
    away_ms: number;
    deduction: TeamDeduction | null;
  }[] = await sql`
    SELECT
      t.id,
      t.number,
      t.name,
      t.language_id,
      l.name AS language_name,
      l.code AS language_code,
      l.color AS language_color,
      COALESCE(SUM(COALESCE(a.points_awarded, a.auto_points_awarded, 0)), 0) AS total_points,
      COALESCE((SELECT away_ms FROM team_away WHERE team_id = t.id), 0)::float8 AS away_ms,
      (
        SELECT json_build_object(
          'points', d.points, 'updatedByName', d.updated_by_name, 'updatedAt', d.updated_at
        )
        FROM team_deductions d WHERE d.team_id = t.id
      ) AS deduction
    FROM teams t
    LEFT JOIN languages l ON l.id = t.language_id
    LEFT JOIN answers a ON a.team_id = t.id
    LEFT JOIN questions q ON q.id = a.question_id AND q.event_id = ${eventId}
    WHERE t.event_id = ${eventId}
    GROUP BY t.id, t.number, t.name, t.language_id, l.name, l.code, l.color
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

// Sets or clears (null) a team's deduction in points (#108). Returns the one it replaced (null: none), for the
// audit log.
export async function saveDeduction(teamId: string, points: number | null, userName: string): Promise<number | null> {
  return await sql.begin(async (tx) => {
    const rows: { points: number }[] = await tx`
      SELECT points FROM team_deductions WHERE team_id = ${teamId} FOR UPDATE
    `;

    if (points !== null) {
      await tx`
        INSERT INTO team_deductions (team_id, points, updated_by_name)
        VALUES (${teamId}, ${points}, ${userName})
        ON CONFLICT (team_id) DO UPDATE
        SET points = EXCLUDED.points, updated_by_name = EXCLUDED.updated_by_name, updated_at = CURRENT_TIMESTAMP
      `;
    } else {
      await tx`DELETE FROM team_deductions WHERE team_id = ${teamId}`;
    }

    return rows[0]?.points ?? null;
  });
}
