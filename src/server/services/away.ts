// Away detection (#97): each team's counted time away in the event's run (team_away), and entry by entry (#108,
// team_away_log).
import { countedAwayMs } from '@/away';
import type { AbsenceItem, AwayLogEntry } from '@/types';
import { sql } from 'bun';

// Every team's counted time away (ms), by team id. Teams with none aren't listed.
export async function getAwayTotals(eventId: string): Promise<Map<string, number>> {
  const rows: { team_id: string; away_ms: string | number }[] = await sql`
    SELECT a.team_id, a.away_ms FROM team_away a JOIN teams t ON t.id = a.team_id WHERE t.event_id = ${eventId}
  `;

  return new Map(rows.map((row) => [row.team_id, Number(row.away_ms)]));
}

export async function getAwayTotal(teamId: string): Promise<number> {
  const rows: { away_ms: string | number }[] = await sql`SELECT away_ms FROM team_away WHERE team_id = ${teamId}`;
  return Number(rows[0]?.away_ms ?? 0);
}

// Adds an absence (server time, ms) to the team's total: the time beyond the grace period (seconds). Only the part
// after the last absence it counted is new, so an absence sent again after a reconnect counts once. One that counted
// goes in the team's log with what was on screen when it started (#108). Returns the new total and the absence as
// counted (null when it was already counted).
export async function recordAbsence(
  teamId: string,
  startedAt: number,
  endedAt: number,
  gracePeriod: number,
  item: AbsenceItem | null = null
) {
  return await sql.begin(async (tx) => {
    const rows: { away_ms: string | number; last_ended_at: string | number }[] = await tx`
      SELECT away_ms, last_ended_at FROM team_away WHERE team_id = ${teamId} FOR UPDATE
    `;
    const total = Number(rows[0]?.away_ms ?? 0);
    const from = Math.max(startedAt, Number(rows[0]?.last_ended_at ?? 0));

    if (endedAt <= from) {
      return { awayMs: total, absence: null };
    }

    const awayMs = endedAt - from;
    const countedMs = countedAwayMs(awayMs, gracePeriod);

    // Nothing when the team is gone (deleted while its page was still sending).
    await tx`
      INSERT INTO team_away (team_id, away_ms, last_ended_at)
      SELECT id, ${countedMs}, ${endedAt} FROM teams WHERE id = ${teamId}
      ON CONFLICT (team_id) DO UPDATE SET away_ms = team_away.away_ms + ${countedMs}, last_ended_at = ${endedAt}
    `;

    if (countedMs > 0) {
      await tx`
        INSERT INTO team_away_log (id, team_id, kind, started_at, ended_at, away_ms, counted_ms, item)
        SELECT ${Bun.randomUUIDv7()}, id, 'absence', ${from}, ${endedAt}, ${awayMs}, ${countedMs},
          ${item ? JSON.stringify(item) : null}::text::jsonb
        FROM teams WHERE id = ${teamId}
      `;
    }

    return { awayMs: total + countedMs, absence: { awayMs, countedMs, gracePeriod } };
  });
}

// A host sets one team's time away back to 0 (#97). The reset goes in the team's log with who did it and the total
// before (#108), when there was one. The last absence's end stays, so an old absence sent late doesn't count again.
// Returns the total before.
export async function resetTeamAway(teamId: string, userName: string): Promise<number> {
  return await sql.begin(async (tx) => {
    const rows: { away_ms: string | number }[] = await tx`
      SELECT away_ms FROM team_away WHERE team_id = ${teamId} FOR UPDATE
    `;
    const before = Number(rows[0]?.away_ms ?? 0);

    if (before > 0) {
      await tx`UPDATE team_away SET away_ms = 0 WHERE team_id = ${teamId}`;
      await tx`
        INSERT INTO team_away_log (id, team_id, kind, started_at, away_ms, user_name)
        VALUES (${Bun.randomUUIDv7()}, ${teamId}, 'reset', ${Date.now()}, ${before}, ${userName})
      `;
    }

    return before;
  });
}

// What a reset of every team cleared, for the audit log: each team that had time away or a deduction.
export type AwayResetTeam = { teamId: string; teamNumber: number; teamName: string; awayMs: number; deduction: number };

// Back to start and Erase all answers (#97, #108): every team's time away goes back to 0, and its log and deduction
// are cleared. The last absence's end stays, so an old absence sent late doesn't count again. Returns the teams that
// had time away or a deduction, with what they had.
export async function resetAway(eventId: string, tx: Bun.TransactionSQL | typeof sql = sql): Promise<AwayResetTeam[]> {
  const rows: {
    id: string;
    number: number;
    name: string;
    away_ms: string | number | null;
    deduction: number | null;
  }[] = await tx`
    SELECT t.id, t.number, t.name, a.away_ms, d.points AS deduction
    FROM teams t
    LEFT JOIN team_away a ON a.team_id = t.id
    LEFT JOIN team_deductions d ON d.team_id = t.id
    WHERE t.event_id = ${eventId} AND (a.away_ms > 0 OR d.points IS NOT NULL)
    ORDER BY t.number
  `;

  await tx`UPDATE team_away SET away_ms = 0 WHERE team_id IN (SELECT id FROM teams WHERE event_id = ${eventId})`;
  await tx`DELETE FROM team_away_log WHERE team_id IN (SELECT id FROM teams WHERE event_id = ${eventId})`;
  await tx`DELETE FROM team_deductions WHERE team_id IN (SELECT id FROM teams WHERE event_id = ${eventId})`;

  return rows.map((row) => ({
    teamId: row.id,
    teamNumber: row.number,
    teamName: row.name,
    awayMs: Number(row.away_ms ?? 0),
    deduction: row.deduction ?? 0
  }));
}

// Every team's time away entry by entry (#108), oldest first, by team id. Teams with none aren't listed.
export async function getAwayLogs(eventId: string): Promise<Map<string, AwayLogEntry[]>> {
  const rows: {
    team_id: string;
    kind: 'absence' | 'reset';
    started_at: string | number;
    ended_at: string | number | null;
    away_ms: string | number;
    counted_ms: string | number | null;
    item: AbsenceItem | null;
    user_name: string | null;
  }[] = await sql`
    SELECT l.team_id, l.kind, l.started_at, l.ended_at, l.away_ms, l.counted_ms, l.item, l.user_name
    FROM team_away_log l JOIN teams t ON t.id = l.team_id
    WHERE t.event_id = ${eventId}
    ORDER BY l.started_at, l.id
  `;
  const logs = new Map<string, AwayLogEntry[]>();

  for (const row of rows) {
    const entry: AwayLogEntry =
      row.kind === 'absence'
        ? {
            kind: 'absence',
            startedAt: Number(row.started_at),
            endedAt: Number(row.ended_at),
            awayMs: Number(row.away_ms),
            countedMs: Number(row.counted_ms),
            item: row.item
          }
        : {
            kind: 'reset',
            startedAt: Number(row.started_at),
            awayMs: Number(row.away_ms),
            userName: row.user_name ?? ''
          };

    logs.set(row.team_id, [...(logs.get(row.team_id) ?? []), entry]);
  }

  return logs;
}
