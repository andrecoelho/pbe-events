// The admin page's Users section (#58). Super admins only; every change goes to the audit log.
import { json, superAdmin } from '@/server/http/middleware';
import { badRequest, notFound, route } from '@/server/http/route';
import { readSort } from '@/server/http/sortParam';
import {
  createResetToken,
  getAdminUser,
  listUserEvents,
  RESET_LINK_HOURS,
  searchUsers,
  setUserDisabled,
  updateUserDetails,
  type AdminUserRow
} from '@/server/services/adminUsers';
import { logAdminAction } from '@/server/services/audit';
import { isEmailTaken } from '@/server/services/users';
import { canReceiveMail } from '@/server/mailDomain';
import { endSession, endUserSessions, listUserSessions, type UserSessionRow } from '@/server/session';
import type { Routes } from '@/server/types';
import { describeDevice } from '@/server/utils/device';
import {
  ADMIN_USER_SORTS,
  type AdminUser,
  type AdminUserResponse,
  type AdminUserSession,
  type AdminUsersResponse,
  type ResetLinkResponse
} from '@/types';
import { z } from 'zod';

const SEARCH_LIMIT = 50;

const iso = (date: Date | null) => (date ? new Date(date).toISOString() : null);

const toAdminUser = (row: AdminUserRow): AdminUser => ({
  id: row.id,
  email: row.email,
  firstName: row.first_name,
  lastName: row.last_name,
  isSuperAdmin: row.is_super_admin,
  disabledAt: iso(row.disabled_at),
  createdAt: iso(row.created_at)!,
  emailVerifiedAt: iso(row.email_verified_at),
  eventCount: row.event_count,
  sessionCount: row.session_count,
  lastActiveAt: iso(row.last_active_at)
});

// Names a session on the admin page without its id, which is the session cookie.
const sessionKey = (sessionId: string) => new Bun.CryptoHasher('sha256').update(sessionId).digest('hex').slice(0, 16);

const toAdminSession = (row: UserSessionRow, currentSessionId: string): AdminUserSession => ({
  key: sessionKey(row.id),
  device: describeDevice(row.user_agent) || 'Unknown device',
  userAgent: row.user_agent,
  ip: row.ip,
  location: row.location,
  createdAt: iso(row.created_at)!,
  lastUsedAt: iso(row.last_used_at),
  current: row.id === currentSessionId
});

const required = (label: string) => z.string().trim().min(1, `${label} is required.`);

const UserDetails = z.object({
  email: required('Email').pipe(z.email('Enter a valid email address.')),
  firstName: required('First name'),
  lastName: required('Last name')
});

async function findUser(id: string) {
  const user = await getAdminUser(id);

  if (!user) {
    throw notFound('User not found');
  }

  return user;
}

export const adminUserRoutes: Routes = {
  // ?q= matches email or name; no q lists everyone. ?sort= (a column of ADMIN_USER_SORTS) and dir=asc|desc order
  // them before the first 50 are taken; without sort, by email.
  '/api/admin/users': {
    GET: route(superAdmin(), async ({ req }): Promise<AdminUsersResponse> => {
      const params = new URL(req.url).searchParams;
      const query = params.get('q') ?? '';
      const rows = await searchUsers(query, SEARCH_LIMIT + 1, readSort(params, ADMIN_USER_SORTS));

      return { users: rows.slice(0, SEARCH_LIMIT).map(toAdminUser), more: rows.length > SEARCH_LIMIT };
    })
  },

  '/api/admin/users/:id': {
    GET: route(superAdmin(), async ({ params: { id = '' }, session }): Promise<AdminUserResponse> => {
      const user = await findUser(id);
      const events = await listUserEvents(id);
      const sessions = await listUserSessions(id);

      return {
        user: toAdminUser(user),
        emailCanReceiveMail: await canReceiveMail(user.email),
        events: events.map((event) => ({ id: event.id, name: event.name, role: event.role_id })),
        sessions: sessions.map((row) => toAdminSession(row, session.id))
      };
    }),

    // Edit name and email.
    PATCH: route(superAdmin(), json(UserDetails), async ({ params: { id = '' }, body, user: admin }) => {
      const user = await findUser(id);

      if (body.email !== user.email && (await isEmailTaken(body.email, id))) {
        throw badRequest('Another account already uses that email.');
      }

      const before = { email: user.email, firstName: user.first_name, lastName: user.last_name };
      const changes = Object.fromEntries(
        (Object.keys(before) as (keyof typeof before)[])
          .filter((field) => before[field] !== body[field])
          .map((field) => [field, { from: before[field], to: body[field] }])
      );

      if (Object.keys(changes).length > 0) {
        await updateUserDetails(id, body);
        await logAdminAction({ user: admin, action: 'user.update', target: user, details: { changes } });
      }

      return {};
    })
  },

  // A one-time link to set a new password, for the admin to send. Earlier links stop working.
  '/api/admin/users/:id/reset-link': {
    POST: route(superAdmin(), async ({ params: { id = '' }, user: admin }): Promise<ResetLinkResponse> => {
      const user = await findUser(id);
      const token = await createResetToken(id, admin.id);

      await logAdminAction({ user: admin, action: 'user.reset_link', target: user });

      return {
        path: `/reset-password/${token}`,
        expiresAt: new Date(Date.now() + RESET_LINK_HOURS * 3600_000).toISOString()
      };
    })
  },

  // Ends every session; their pages go back to the login page.
  '/api/admin/users/:id/sign-out': {
    POST: route(superAdmin(), async ({ params: { id = '' }, user: admin }) => {
      const user = await findUser(id);
      const sessions = await endUserSessions(id);

      await logAdminAction({ user: admin, action: 'user.sign_out', target: user, details: { sessions } });

      return { sessions };
    })
  },

  // Ends one session (a key from the user's sessions); that device's pages go back to the login page.
  '/api/admin/users/:id/sessions/:key/sign-out': {
    POST: route(superAdmin(), async ({ params: { id = '', key = '' }, user: admin }) => {
      const user = await findUser(id);
      const session = (await listUserSessions(id)).find((row) => sessionKey(row.id) === key);

      if (!session || !(await endSession(id, session.id))) {
        throw notFound('That session has already ended.');
      }

      await logAdminAction({
        user: admin,
        action: 'user.sign_out_session',
        target: user,
        details: { device: describeDevice(session.user_agent) || 'Unknown device', ip: session.ip }
      });

      return {};
    })
  },

  // Disabling also signs them out everywhere. You can't disable yourself.
  '/api/admin/users/:id/disable': {
    POST: route(superAdmin(), async ({ params: { id = '' }, user: admin }) => {
      const user = await findUser(id);

      if (id === admin.id) {
        throw badRequest('You can’t disable your own account.');
      }

      await setUserDisabled(id, true);
      await endUserSessions(id);
      await logAdminAction({ user: admin, action: 'user.disable', target: user });

      return {};
    })
  },

  '/api/admin/users/:id/enable': {
    POST: route(superAdmin(), async ({ params: { id = '' }, user: admin }) => {
      const user = await findUser(id);

      await setUserDisabled(id, false);
      await logAdminAction({ user: admin, action: 'user.enable', target: user });

      return {};
    })
  }
};
