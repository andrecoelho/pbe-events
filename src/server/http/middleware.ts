import {
  badRequest,
  forbidden,
  locked,
  middleware,
  notFound,
  tooManyRequests,
  unauthorized
} from '@/server/http/route';
import type { BaseCtx } from '@/server/http/route';
import { getEventForRoles, getEventRole, type EventWithRole, type Role } from '@/server/services/permissions';
import { questionsLocked } from '@/server/services/runs';
import { getSessionUser, type SessionUser } from '@/server/session';
import { requestIp } from '@/server/utils/clientIp';
import type { Session } from '@/server/types';
import { z } from 'zod';

type AuthCtx = BaseCtx & { session?: Session; user?: SessionUser };

// Loads the session and user once per request, whichever middleware asks first.
async function requireUser(ctx: AuthCtx) {
  if (!ctx.user) {
    const found = await getSessionUser(ctx.req, ctx.server);

    if (!found) {
      throw unauthorized();
    }

    ctx.session = found.session;
    ctx.user = found.user;
  }

  return ctx.user;
}

// 401 unless the request has a live session. Adds `session` and `user`.
export const auth = () =>
  middleware<{ session: Session; user: SessionUser }>(async (ctx, next) => {
    await requireUser(ctx);
    return next();
  });

// 403 unless the user is a super admin. Signs the user in itself, so it can stand alone.
export const superAdmin = () =>
  middleware<{ session: Session; user: SessionUser }>(async (ctx, next) => {
    const user = await requireUser(ctx);

    if (!user.is_super_admin) {
      throw forbidden();
    }

    return next();
  });

// 403 unless the user is a super admin or has one of `roles` on the `:id` event (the admin page's event pages,
// #89: super admins see every event without being in it). Signs the user in itself. Doesn't check the event
// exists for super admins; the handler does.
export const eventRoleOrSuperAdmin = (...roles: Role[]) =>
  middleware<{ session: Session; user: SessionUser }>(async (ctx, next) => {
    const user = await requireUser(ctx);

    if (!user.is_super_admin && !(await getEventForRoles(ctx.params.id ?? '', user.id, roles))) {
      throw forbidden();
    }

    return next();
  });

interface EventRoleOptions {
  // Where the event id comes from. Defaults to the `:id` or `:eventId` path param.
  eventId?: (ctx: BaseCtx) => string | undefined | Promise<string | undefined>;
}

// What eventRole() adds to the context.
export type EventRoleAdds = { session: Session; user: SessionUser; event: EventWithRole };

// 403 unless the user has one of `roles` on the event. Signs the user in itself.
// Adds `session`, `user` and `event` ({ id, name, role_id }).
export function eventRole(...args: [...Role[]] | [...Role[], EventRoleOptions]) {
  const last = args.at(-1);
  const options: EventRoleOptions = typeof last === 'object' ? last : {};
  const roles = args.filter((arg): arg is Role => typeof arg === 'string');

  return middleware<EventRoleAdds>(async (ctx, next) => {
    const user = await requireUser(ctx);
    const eventId = options.eventId ? await options.eventId(ctx) : (ctx.params.id ?? ctx.params.eventId);

    if (!eventId) {
      throw notFound('Event not found');
    }

    const event = await getEventRole(eventId, user.id);

    // Same answer whether the event is missing or not theirs, so ids can't be probed.
    if (!event || !roles.includes(event.role_id)) {
      throw forbidden();
    }

    (ctx as BaseCtx & { event?: EventWithRole }).event = event;

    return next();
  });
}

// Parses the JSON body with a Zod schema. 400 with the first problem's message in `error` and
// every problem by field in `fields`. Adds `body`, typed from the schema.
export const QUESTIONS_LOCKED_MESSAGE =
  'The event is running, so its languages can’t change and nothing can be imported. Try again once the run is ' +
  'completed or set back to the start.';

// Refuses a change to the event's languages, an import, or unlocking every question while its run is in progress
// or paused (#12), with a 423 and `questionsLocked: true`. Questions themselves follow the freeze instead (#95,
// services/questionFreeze.ts). Goes after eventRole(), which loads the event.
export const questionsUnlocked = () =>
  middleware<{}>(async (ctx, next) => {
    const { event } = ctx as BaseCtx & Partial<EventRoleAdds>;

    if (!event) {
      throw new Error('questionsUnlocked() goes after eventRole()');
    }

    if (await questionsLocked(event.id)) {
      throw locked(QUESTIONS_LOCKED_MESSAGE, { questionsLocked: true });
    }

    return next();
  });

export const json = <S extends z.ZodType>(schema: S) =>
  middleware<{ body: z.output<S> }>(async (ctx, next) => {
    let raw: unknown;

    try {
      raw = await ctx.req.json();
    } catch {
      throw badRequest('The request body must be JSON.');
    }

    const result = schema.safeParse(raw);

    if (!result.success) {
      // The message goes straight to the user, so schemas should word their errors for people.
      throw badRequest(result.error.issues[0]?.message ?? 'Invalid request', {
        fields: z.flattenError(result.error).fieldErrors
      });
    }

    (ctx as BaseCtx & { body?: unknown }).body = result.data;

    return next();
  });

// The client's address (see requestIp).
export function clientIp(ctx: BaseCtx) {
  return requestIp(ctx.req, ctx.server);
}

interface RateLimitOptions {
  limit: number;
  windowMs: number;
  // Who is being limited. Defaults to the client's IP address.
  key?: (ctx: BaseCtx) => string;
}

// In-memory fixed-window limiter (one process, so no shared store needed). `hit(key)` counts an attempt and throws a
// 429 (with Retry-After) once `limit` is passed within the window. Each call keeps its own counts.
export function limiter({ limit, windowMs }: { limit: number; windowMs: number }) {
  const windows = new Map<string, { count: number; resetAt: number }>();
  let nextSweep = 0;

  return function hit(key: string) {
    const now = Date.now();

    if (now >= nextSweep) {
      for (const [k, window] of windows) {
        if (window.resetAt <= now) windows.delete(k);
      }

      nextSweep = now + windowMs;
    }

    let window = windows.get(key);

    if (!window || window.resetAt <= now) {
      window = { count: 0, resetAt: now + windowMs };
      windows.set(key, window);
    }

    window.count++;

    if (window.count > limit) {
      const seconds = Math.ceil((window.resetAt - now) / 1000);
      const wait = seconds > 90 ? `${Math.ceil(seconds / 60)} minutes` : `${seconds} seconds`;

      throw tooManyRequests(`Too many attempts. Try again in ${wait}.`, seconds);
    }
  };
}

// limiter() as a middleware, counting every request to the route. Create one per route.
export function rateLimit({ limit, windowMs, key = clientIp }: RateLimitOptions) {
  const hit = limiter({ limit, windowMs });

  return middleware<{}>(async (ctx, next) => {
    hit(key(ctx));

    return next();
  });
}
