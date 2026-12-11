// Event management on the admin page (#59): every event, ownership transfers, and super admins joining an event.
import type { AdminEventSort } from '@/types';
import { sql } from 'bun';

export interface AdminEventRow {
  id: string;
  name: string;
  created_at: Date;
  owner_email: string | null;
  owner_name: string | null;
  people_count: number;
  team_count: number;
  question_count: number;
  run_status: string | null;
}

// Events whose name or owner's email contains `query` (all when it's empty), newest first, at most `limit`.
const SORT_EXPRESSIONS = {
  name: sql`lower(e.name)`,
  owner: sql`lower(coalesce(nullif(trim(o.first_name || ' ' || o.last_name), ''), o.email))`,
  people: sql`people_count`,
  teams: sql`team_count`,
  questions: sql`question_count`,
  // In the order a run goes through them; no run sorts last.
  run: sql`CASE r.status WHEN 'not_started' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'paused' THEN 2 WHEN 'completed' THEN 3 END`,
  created: sql`e.created_at`
};

function orderBy(sort: AdminEventSort | null) {
  if (!sort) {
    return sql`e.created_at DESC, e.id`;
  }

  const expression = SORT_EXPRESSIONS[sort.column];

  return sort.direction === 'desc'
    ? sql`${expression} DESC NULLS LAST, lower(e.name), e.id`
    : sql`${expression} ASC NULLS LAST, lower(e.name), e.id`;
}

export async function listAllEvents(
  query: string,
  limit: number,
  sort: AdminEventSort | null = null,
  offset = 0
): Promise<AdminEventRow[]> {
  const pattern = `%${query.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

  return await sql`
    SELECT e.id, e.name, e.created_at,
      o.email AS owner_email, trim(o.first_name || ' ' || o.last_name) AS owner_name,
      (SELECT count(*)::int FROM permissions p WHERE p.event_id = e.id) AS people_count,
      (SELECT count(*)::int FROM teams t WHERE t.event_id = e.id) AS team_count,
      (SELECT count(*)::int FROM questions q WHERE q.event_id = e.id) AS question_count,
      r.status AS run_status
    FROM events e
    -- One owner, should an event ever have two: a second row would repeat the event.
    LEFT JOIN LATERAL (
      SELECT u.* FROM permissions op JOIN users u ON u.id = op.user_id
      WHERE op.event_id = e.id AND op.role_id = 'owner'
      ORDER BY u.email
      LIMIT 1
    ) o ON true
    LEFT JOIN runs r ON r.event_id = e.id
    WHERE e.name ILIKE ${pattern} OR o.email ILIKE ${pattern}
    ORDER BY ${orderBy(sort)}
    LIMIT ${limit} OFFSET ${offset}
  `;
}

// Makes the user the event's owner. The previous owner stays on as an admin. Returns the previous owner's id.
export async function transferOwnership(eventId: string, newOwnerId: string): Promise<string | null> {
  return await sql.begin(async (tx) => {
    const previous: { user_id: string }[] = await tx`
      UPDATE permissions SET role_id = 'admin'
      WHERE event_id = ${eventId} AND role_id = 'owner' AND user_id != ${newOwnerId}
      RETURNING user_id
    `;

    await tx`
      INSERT INTO permissions (user_id, event_id, role_id) VALUES (${newOwnerId}, ${eventId}, 'owner')
      ON CONFLICT (user_id, event_id) DO UPDATE SET role_id = 'owner'
    `;

    return previous[0]?.user_id ?? null;
  });
}

// Adds the user to the event as an admin, unless they already have a role there. True when added.
export async function joinEvent(eventId: string, userId: string) {
  const rows = await sql`
    INSERT INTO permissions (user_id, event_id, role_id) VALUES (${userId}, ${eventId}, 'admin')
    ON CONFLICT (user_id, event_id) DO NOTHING
    RETURNING user_id
  `;

  return rows.length > 0;
}

// Removes the user's role on the event, unless they own it. True when removed.
export async function leaveEvent(eventId: string, userId: string) {
  const rows = await sql`
    DELETE FROM permissions WHERE event_id = ${eventId} AND user_id = ${userId} AND role_id != 'owner'
    RETURNING user_id
  `;

  return rows.length > 0;
}
