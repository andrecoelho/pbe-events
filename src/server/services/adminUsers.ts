// User management on the admin page (#58): search, edit, disable, and one-time password reset links.
import { hashToken, newToken } from '@/server/utils/tokens';
import type { AdminUserSort } from '@/types';
import { sql } from 'bun';

// How long a reset link works.
export const RESET_LINK_HOURS = 24;

export interface AdminUserRow {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  is_super_admin: boolean;
  disabled_at: Date | null;
  created_at: Date;
  email_verified_at: Date | null;
  event_count: number;
  session_count: number;
  // The last use of any of their sessions, to within a day (sessions record it at most once a day). Null when
  // unknown: no sessions, or only sessions from before last_used_at was recorded (migration 0009).
  last_active_at: Date | null;
}

const USER_COLUMNS = sql`
  u.id, u.email, u.first_name, u.last_name, u.is_super_admin, u.disabled_at, u.created_at, u.email_verified_at,
  (SELECT count(*)::int FROM permissions p WHERE p.user_id = u.id) AS event_count,
  (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id AND s.expires_at > CURRENT_TIMESTAMP) AS session_count,
  (SELECT max(s.last_used_at) FROM sessions s WHERE s.user_id = u.id) AS last_active_at
`;

const SORT_EXPRESSIONS = {
  name: sql`lower(u.first_name || ' ' || u.last_name)`,
  email: sql`lower(u.email)`,
  events: sql`event_count`,
  devices: sql`session_count`,
  lastActive: sql`last_active_at`,
  joined: sql`u.created_at`
};

// Users whose email or name contains `query` (all users when it's empty), at most `limit`, in `sort`'s order
// (by email without one). Unknown values (last active) come last either way; ties go by email.
export async function searchUsers(
  query: string,
  limit: number,
  sort: AdminUserSort | null = null
): Promise<AdminUserRow[]> {
  const pattern = `%${query.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

  return await sql`
    SELECT ${USER_COLUMNS}
    FROM users u
    WHERE u.email ILIKE ${pattern} OR (u.first_name || ' ' || u.last_name) ILIKE ${pattern}
    ORDER BY ${orderBy(sort)}
    LIMIT ${limit}
  `;
}

function orderBy(sort: AdminUserSort | null) {
  if (!sort) {
    return sql`lower(u.email), u.id`;
  }

  const expression = SORT_EXPRESSIONS[sort.column];

  return sort.direction === 'desc'
    ? sql`${expression} DESC NULLS LAST, lower(u.email), u.id`
    : sql`${expression} ASC NULLS LAST, lower(u.email), u.id`;
}

export async function getAdminUser(userId: string): Promise<AdminUserRow | null> {
  const rows: AdminUserRow[] = await sql`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = ${userId}`;

  return rows[0] ?? null;
}

// The events the user has a role on.
export async function listUserEvents(userId: string): Promise<{ id: string; name: string; role_id: string }[]> {
  return await sql`
    SELECT events.id, events.name, permissions.role_id
    FROM permissions JOIN events ON events.id = permissions.event_id
    WHERE permissions.user_id = ${userId}
    ORDER BY CASE permissions.role_id WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, events.name
  `;
}

export async function updateUserDetails(
  userId: string,
  details: { email: string; firstName: string; lastName: string }
) {
  await sql`
    UPDATE users SET email = ${details.email}, first_name = ${details.firstName}, last_name = ${details.lastName},
      -- An email the admin typed isn't proved to reach the person (#20).
      email_verified_at = CASE WHEN email = ${details.email} THEN email_verified_at END
    WHERE id = ${userId}
  `;
}

export async function setUserDisabled(userId: string, disabled: boolean) {
  if (disabled) {
    await sql`UPDATE users SET disabled_at = CURRENT_TIMESTAMP WHERE id = ${userId} AND disabled_at IS NULL`;
  } else {
    await sql`UPDATE users SET disabled_at = NULL WHERE id = ${userId}`;
  }
}

// A new one-time reset link token for the user, working for `hours`; earlier unused ones stop working.
// `createdBy` is the admin who made it, or the user themself for a link they asked for by email (#20).
export async function createResetToken(userId: string, createdBy: string, hours = RESET_LINK_HOURS) {
  const token = newToken();

  await sql.begin(async (tx) => {
    await tx`DELETE FROM password_reset_tokens WHERE user_id = ${userId}`;
    await tx`
      INSERT INTO password_reset_tokens (token_hash, user_id, created_by, expires_at)
      VALUES (${hashToken(token)}, ${userId}, ${createdBy}, CURRENT_TIMESTAMP + make_interval(hours => ${hours}))
    `;
  });

  return token;
}

// Sets the password of the token's user and uses the token up. The user id, or null when the token is unknown,
// used or expired. A link the user asked for by email (#20) also confirms their email: it reached them.
export async function resetPasswordWithToken(token: string, password: string): Promise<string | null> {
  const passwordHash = await Bun.password.hash(password);

  const rows: { user_id: string }[] = await sql.begin(async (tx) => {
    const used: { user_id: string; created_by: string }[] = await tx`
      UPDATE password_reset_tokens SET used_at = CURRENT_TIMESTAMP
      WHERE token_hash = ${hashToken(token)} AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP
      RETURNING user_id, created_by
    `;

    if (used[0]) {
      await tx`
        UPDATE users SET password = ${passwordHash},
          email_verified_at = CASE WHEN ${used[0].created_by === used[0].user_id} THEN CURRENT_TIMESTAMP ELSE email_verified_at END
        WHERE id = ${used[0].user_id}
      `;
    }

    return used;
  });

  return rows[0]?.user_id ?? null;
}
