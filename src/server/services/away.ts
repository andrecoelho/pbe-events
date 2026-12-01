// Away detection (#97): each team's counted time away in the event's run (team_away).
import { countedAwayMs } from '@/away';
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
// after the last absence it counted is new, so an absence sent again after a reconnect counts once. Returns the new
// total and the absence as counted (null when it was already counted).
export async function recordAbsence(teamId: string, startedAt: number, endedAt: number, gracePeriod: number) {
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

    return { awayMs: total + countedMs, absence: { awayMs, countedMs, gracePeriod } };
  });
}

// Sets the counted time away back to 0: one team's (the host's reset), or every team's in the event (Back to start,
// Erase all answers). The last absence's end stays, so an old absence sent late doesn't count again.
export async function resetAway(eventId: string, teamId?: string, tx: Bun.TransactionSQL | typeof sql = sql) {
  await tx`
    UPDATE team_away SET away_ms = 0
    WHERE team_id IN (SELECT id FROM teams WHERE event_id = ${eventId}) ${teamId ? tx`AND team_id = ${teamId}` : tx``}
  `;
}
