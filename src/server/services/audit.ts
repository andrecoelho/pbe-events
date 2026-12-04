// The admin audit log (#61): every action taken from the admin page, and clearing a question’s answers or grades (#96).
import { sql } from 'bun';

import type { AwayResetTeam } from '@/server/services/away';
import type { AuditAction } from '@/types';

export type { AuditAction };

export interface AuditEntry {
  id: string;
  created_at: Date;
  user_id: string;
  user_email: string;
  action: AuditAction;
  event_id: string | null;
  event_name: string | null;
  details: Record<string, unknown>;
}

// `target`: the user the action was done to, kept in the details. Without the user's email or the event's name (e.g.
// from a host's socket, which knows only ids), they're looked up.
export async function logAdminAction(entry: {
  user: { id: string; email?: string };
  action: AuditAction;
  event?: { id: string; name?: string } | null;
  target?: { id: string; email: string };
  details?: Record<string, unknown>;
}) {
  await sql`
    INSERT INTO admin_audit_log (id, user_id, user_email, action, event_id, event_name, details)
    VALUES (
      ${Bun.randomUUIDv7()}, ${entry.user.id},
      COALESCE(${entry.user.email ?? null}, (SELECT email FROM users WHERE id = ${entry.user.id}), ''), ${entry.action},
      ${entry.event?.id ?? null},
      COALESCE(${entry.event?.name ?? null}, (SELECT name FROM events WHERE id = ${entry.event?.id ?? null})), ${JSON.stringify({ ...(entry.target && { targetUserId: entry.target.id, targetEmail: entry.target.email }), ...entry.details })}::text::jsonb
    )
  `;
}

// The newest entries, `limit` at a time; pass the last id seen as `before` for the next page.
export async function listAdminActions(limit: number, before?: string): Promise<AuditEntry[]> {
  return before
    ? await sql`SELECT * FROM admin_audit_log WHERE id < ${before} ORDER BY id DESC LIMIT ${limit}`
    : await sql`SELECT * FROM admin_audit_log ORDER BY id DESC LIMIT ${limit}`;
}

// Back to start or Erase all answers set every team's time away back to 0 and cleared the deductions (#108): one entry
// with what each team had, so organizers can see it was reset, by whom and from what. None when no team had any.
export async function logAwayReset(
  user: { id: string; email?: string },
  event: { id: string; name?: string },
  reason: 'back_to_start' | 'erase_answers',
  teams: AwayResetTeam[]
) {
  if (teams.length > 0) {
    await logAdminAction({
      user,
      action: 'team.reset_away',
      event,
      details: {
        reason,
        teams: teams.map(({ teamNumber, teamName, awayMs, deduction }) => ({ teamNumber, teamName, awayMs, deduction }))
      }
    });
  }
}
