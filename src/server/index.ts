import './validate-app-data';

import { APP_PATH, FORGOT_PASSWORD_PATH, movedAppUrl, SIGNUP_PATH } from '@/eventUrls';
import app from '@/frontend/app/app.html';
import login from '@/frontend/login/login.html';
import presenter from '@/frontend/presenter/presenter.html';
import team from '@/frontend/team/team.html';
import { createDocsRoutes } from '@/server/docs/site';
import { createAdminRoutes } from '@/server/routes/admin';
import { adminUserRoutes } from '@/server/routes/adminUsers';
import { announcementRoutes } from '@/server/routes/announcement';
import { answersRoutes } from '@/server/routes/answers';
import { authRoutes } from '@/server/routes/auth';
import { createEventOverviewRoutes } from '@/server/routes/eventOverview';
import { createEventFileRoutes } from '@/server/routes/eventFile';
import { eventsRoutes } from '@/server/routes/events';
import { createJoinRoutes } from '@/server/routes/join';
import { createLanguagesRoutes } from '@/server/routes/languages';
import { createPermissionRoutes } from '@/server/routes/permissions';
import { createQuestionsRoutes } from '@/server/routes/questions';
import { createResultsRoutes } from '@/server/routes/results';
import { createRunsRoutes } from '@/server/routes/runs';
import { sessionRoutes } from '@/server/routes/session';
import { createSlidesRoutes } from '@/server/routes/slides';
import { createTeamsRoutes } from '@/server/routes/teams';
import { userRoutes } from '@/server/routes/users';
import { recordConsoleProblems } from '@/server/recentErrors';
import { getSession } from '@/server/session';
import { apiNotFound, textNotFound } from '@/server/utils/responses';
import { WebSocketServer } from '@/server/webSocket';
import { getCookie } from '@/server/utils/cookies';
import { getPresenterCode, PRESENTER_CODE_COOKIE } from '@/server/services/runs';
import { sql } from 'bun';
import { join } from 'node:path';
import landingPage from '../../site/index.html';
import docsLayout from '../../site/layout.html';
import { styleText } from 'node:util';

// The admin page's Health section shows the last errors and warnings (#60).
recordConsoleProblems();

const appNounce = Bun.randomUUIDv7();
const loginNounce = Bun.randomUUIDv7();
const presenterNounce = Bun.randomUUIDv7();
const teamNounce = Bun.randomUUIDv7();
const docsLayoutNounce = Bun.randomUUIDv7();

const wsServer = new WebSocketServer();

// The out-of-date notice (#22, src/frontend/browserCheck.ts), built on first use. The HTML routes load it as its own
// classic script, not as part of their bundles, so it still runs on a browser too old for the app.
let browserCheck: Promise<string> | undefined;

function buildBrowserCheck() {
  return Bun.build({
    entrypoints: [join(import.meta.dir, '../frontend/browserCheck.ts')],
    target: 'browser',
    format: 'iife',
    minify: true
  }).then((result) => result.outputs[0]!.text());
}
const isDevelopment = process.env.NODE_ENV !== 'production';

const server = Bun.serve({
  routes: {
    [`/${loginNounce}`]: login,
    [`/${appNounce}`]: app,
    [`/${teamNounce}`]: team,
    [`/${presenterNounce}`]: presenter,
    [`/${docsLayoutNounce}`]: docsLayout,
    // The landing page (#81).
    '/': landingPage,
    '/browser-check.js': {
      GET: async () => {
        browserCheck ??= buildBrowserCheck();

        return new Response(await browserCheck, {
          headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' }
        });
      }
    },
    // Railway's deploy health check: the server is up and can reach the database.
    '/api/health': {
      GET: async () => {
        await sql`select 1`;
        return new Response('ok');
      }
    },
    ...authRoutes,
    ...answersRoutes,
    ...sessionRoutes,
    ...eventsRoutes,
    ...createEventFileRoutes(wsServer),
    ...createEventOverviewRoutes(wsServer),
    ...createPermissionRoutes(wsServer),
    ...createTeamsRoutes(wsServer),
    ...createJoinRoutes(wsServer),
    ...createLanguagesRoutes(wsServer),
    ...userRoutes,
    ...createQuestionsRoutes(wsServer),
    ...createSlidesRoutes(wsServer),
    ...createResultsRoutes(wsServer),
    ...createRunsRoutes(wsServer),
    ...createAdminRoutes(wsServer),
    ...adminUserRoutes,
    ...announcementRoutes,
    // The docs (#79): Markdown pages filled into the bundled layout.
    ...createDocsRoutes(
      (): Promise<string> => fetch(`${server.url}${docsLayoutNounce}`).then((res) => res.text()),
      isDevelopment
    )
  },
  async fetch(req): Promise<Response | undefined> {
    const url = new URL(req.url);
    const session = await getSession(req, server);

    if (url.pathname === '/event-run/ws') {
      return wsServer.upgradeWebSocket(req, session);
    }

    // The team screen, and the pages where a team joins with its code (/join, /join/K7P4QX).
    if (url.pathname === '/event-run/team' || url.pathname === '/join' || url.pathname.startsWith('/join/')) {
      return await fetch(`${server.url}${teamNounce}`);
    }

    // The app moved under /app (#80), and event pages under /app/events/:id/<section> (#15); old links and bookmarks
    // still work.
    const movedTo = movedAppUrl(url.pathname);

    if (movedTo) {
      return Response.redirect(`${movedTo}${url.search}`, 302);
    }

    if (url.pathname.startsWith('/api')) {
      return apiNotFound();
    }

    // Creating an account and asking for a reset link (#81) are for the signed out; signed in, they open the app.
    if (url.pathname === SIGNUP_PATH || url.pathname === FORGOT_PASSWORD_PATH) {
      return session ? Response.redirect(APP_PATH, 302) : await fetch(`${server.url}${loginNounce}`);
    }

    // Setting a new password with a reset link (#58) works signed in or not.
    if (url.pathname.startsWith('/reset-password/')) {
      return await fetch(`${server.url}${loginNounce}`);
    }

    const isAppPage = url.pathname === APP_PATH || url.pathname.startsWith(`${APP_PATH}/`);

    if (isAppPage || url.pathname === '/event-run/presenter') {
      // Signed out, a presenter screen opens with the presenter code this device joined with (#117); a code that's no
      // longer the event's sends it to /join for the new one.
      if (!session && !isAppPage) {
        const code = getCookie(req, PRESENTER_CODE_COOKIE);

        if (code) {
          const eventId = url.searchParams.get('eventId');

          return eventId && code === (await getPresenterCode(eventId))
            ? await fetch(`${server.url}${presenterNounce}`)
            : Response.redirect('/join', 302);
        }
      }

      // Signing in on the page reloads it, so it then opens what the link pointed to.
      if (!session) {
        return await fetch(`${server.url}${loginNounce}`);
      }

      return await fetch(`${server.url}${isAppPage ? appNounce : presenterNounce}`);
    }

    if (session && url.pathname.startsWith('/user-image')) {
      const userId = url.pathname.split('/')[2];

      if (typeof userId === 'string' && userId.length > 0) {
        const file = Bun.file(join(global.PBE.imageDir, `${userId}`));

        if (await file.exists()) {
          return new Response(file);
        }
      }
    }

    return textNotFound();
  },
  websocket: wsServer.createHandlers(),
  development: isDevelopment
});

// Set WebSocket server reference
wsServer.setServer(server);

console.log(`🚀 Server running at ${styleText('green', server.url.toString())}`);
console.log(`${isDevelopment ? '🚧 Development' : '🛣️ Production'} mode`);

// Handle graceful shutdown
const shutdown = () => {
  console.log('\n🛑 Shutting down server...');
  sql.end();
  console.log('✅ Database connection closed');
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
