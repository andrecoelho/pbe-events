import { getCookie } from '@/server/utils/cookies';
import { sql } from 'bun';
import type { Session } from '@/server/types';
import { requestIp } from '@/server/utils/clientIp';
import type { BunRequest, Server } from 'bun';

// A session lasts this long after its last use. It's renewed (with its last_used_at, for the admin pages) at most
// once a day, so most requests only read it; a request from a new address also records that address (#98).
const SESSION_DAYS = 30;

export interface SessionUser {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  avatar_url: string | null;
  is_super_admin: boolean;
  // Null until the email is confirmed (#20).
  email_verified_at: Date | null;
}

export function getSessionIdFromCookies(req: Request) {
  return getCookie(req, 'sessionId');
}

// Where a request comes from: its address and browser.
export interface SessionClient {
  ip: string;
  userAgent: string | null;
}

export function sessionClient(req: Request, server: Server<unknown>): SessionClient {
  return { ip: requestIp(req, server), userAgent: req.headers.get('user-agent') };
}

export async function createSession(userId: string, client: SessionClient) {
  const sessionId = Bun.randomUUIDv7();

  await sql`DELETE FROM sessions WHERE expires_at <= CURRENT_TIMESTAMP`;
  await sql`
    INSERT INTO sessions (id, user_id, expires_at, last_used_at, ip, user_agent)
    VALUES (
      ${sessionId}, ${userId}, CURRENT_TIMESTAMP + make_interval(days => ${SESSION_DAYS}), CURRENT_TIMESTAMP,
      ${client.ip}, ${client.userAgent}
    )
  `;

  return sessionId;
}

// Renews the session once a day, and records a new address (and the browser with it) whenever it changes. A new
// address clears the location, which belongs to the old one.
async function renewSession(session: Session, client: SessionClient) {
  const renewAfter = Date.now() + (SESSION_DAYS - 1) * 24 * 60 * 60 * 1000;
  const renew = new Date(session.expires_at).getTime() < renewAfter;
  const moved = session.ip !== client.ip;

  if (renew) {
    await sql`
      UPDATE sessions
      SET expires_at = CURRENT_TIMESTAMP + make_interval(days => ${SESSION_DAYS}), last_used_at = CURRENT_TIMESTAMP
      WHERE id = ${session.id}
    `;
  }

  if (moved) {
    await sql`
      UPDATE sessions SET ip = ${client.ip}, user_agent = ${client.userAgent}, location = NULL WHERE id = ${session.id}
    `;
  }
}

export async function getSession(req: Request, server: Server<unknown>) {
  const sessionId = getSessionIdFromCookies(req);

  if (!sessionId) {
    return null;
  }

  const result: Session[] = await sql`
    SELECT sessions.* FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.id = ${sessionId} AND sessions.expires_at > CURRENT_TIMESTAMP AND users.disabled_at IS NULL
  `;
  const session = result[0];

  if (!session) {
    return null;
  }

  await renewSession(session, sessionClient(req, server));

  return session;
}

// The session and its user in one query, for route()'s auth().
export async function getSessionUser(
  req: Request,
  server: Server<unknown>
): Promise<{ session: Session; user: SessionUser } | null> {
  const sessionId = getSessionIdFromCookies(req);

  if (!sessionId) {
    return null;
  }

  const rows: (SessionUser & { session_id: string; created_at: Date; expires_at: Date; ip: string | null })[] =
    await sql`
    SELECT sessions.id AS session_id, sessions.created_at, sessions.expires_at, sessions.ip,
      users.id, users.email, users.first_name, users.last_name, users.avatar_url, users.is_super_admin,
      users.email_verified_at
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.id = ${sessionId} AND sessions.expires_at > CURRENT_TIMESTAMP AND users.disabled_at IS NULL
  `;
  const row = rows[0];

  if (!row) {
    return null;
  }

  const { session_id, created_at, expires_at, ip, ...user } = row;
  const session: Session = { id: session_id, user_id: user.id, created_at, expires_at, ip };

  await renewSession(session, sessionClient(req, server));

  return { session, user };
}

const sessionEndedListeners = new Set<(sessionId: string) => void>();

// Calls the listener with the id of every session that logs out (the WebSocket server closes its sockets).
export function onSessionEnded(listener: (sessionId: string) => void) {
  sessionEndedListeners.add(listener);
}

export async function deleteSession(req: BunRequest) {
  const sessionId = getSessionIdFromCookies(req);

  if (!sessionId) {
    return;
  }

  await sql`DELETE FROM sessions WHERE id = ${sessionId}`;

  sessionEndedListeners.forEach((listener) => listener(sessionId));
}

// Signs the user out everywhere: deletes every session and closes their sockets. Returns how many there were.
export async function endUserSessions(userId: string) {
  const rows: { id: string }[] = await sql`DELETE FROM sessions WHERE user_id = ${userId} RETURNING id`;

  rows.forEach(({ id }) => sessionEndedListeners.forEach((listener) => listener(id)));

  return rows.length;
}

export interface UserSessionRow {
  id: string;
  ip: string | null;
  user_agent: string | null;
  location: string | null;
  created_at: Date;
  last_used_at: Date | null;
}

// A user's live sessions, most recently used first.
export async function listUserSessions(userId: string): Promise<UserSessionRow[]> {
  return await sql`
    SELECT id, ip, user_agent, location, created_at, last_used_at FROM sessions
    WHERE user_id = ${userId} AND expires_at > CURRENT_TIMESTAMP
    ORDER BY last_used_at DESC NULLS LAST, created_at DESC
  `;
}

// Ends one of a user's sessions and closes its sockets. False when it was already gone.
export async function endSession(userId: string, sessionId: string) {
  const rows: { id: string }[] = await sql`
    DELETE FROM sessions WHERE id = ${sessionId} AND user_id = ${userId} RETURNING id
  `;

  rows.forEach(({ id }) => sessionEndedListeners.forEach((listener) => listener(id)));

  return rows.length > 0;
}

// The ids, out of sessionIds, of sessions that still exist and haven't expired.
export async function getLiveSessionIds(sessionIds: string[]) {
  if (sessionIds.length === 0) {
    return new Set<string>();
  }

  const rows: { id: string }[] = await sql`
    SELECT id FROM sessions WHERE id IN ${sql(sessionIds)} AND expires_at > CURRENT_TIMESTAMP
  `;

  return new Set(rows.map((row) => row.id));
}
