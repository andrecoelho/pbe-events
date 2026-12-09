# PBE Events

Runs Pathfinder Bible Experience quiz events: organizers write questions in several languages, a presenter screen shows them, teams answer from their own devices in real time, and judges grade. One Bun process serves the API, the WebSocket and the React pages.

## Commands

```bash
mise run dev           # bun install, apply migrations, dev server with hot reload (local Postgres)
mise run dev:staging   # dev server against the staging database through a Railway tunnel
bun run typecheck      # tsc (TypeScript 7)
bun run lint           # oxlint; must have 0 errors (warnings are known issues)
bun run format         # oxfmt; `format:check` is what CI runs
bun test               # bun:test, files named *.test.ts next to the code
bun run test:e2e       # browser tests for running an event (Playwright; see Testing a live run)
bun run test:e2e:smoke # their smoke subset in WebKit and Firefox; before each release
bun run screenshots    # local only: regenerate the landing page and docs screenshots (screenshots/, #85)
bun run smoke [ref]    # local only: API write-path smoke test here vs. a git ref (default origin/staging), diffed
bun run migrate        # apply pending migrations to POSTGRES_URL
bun run db:reset       # local only: rebuild the database from migrations (asks first)
bun run db:seed        # local only: demo@example.com / demo-password owning "Demo Event"
```

CI (`.github/workflows/ci.yml`) runs typecheck, lint, format check and tests in one job and the browser tests (Chromium) in a parallel one. Run them before pushing.

Tests: running an event, answering and grading must not break, so a change to them updates the WebSocket protocol tests and the browser tests for running an event (#78). Other changes (the CRUD pages) add or update unit and database tests (`*.db.test.ts`: they need a local Postgres, `src/server/testing/localDatabase.ts`, and CI runs them on an empty, freshly migrated one, so each builds its own data); no browser tests for them.

## Testing a live run

Running an event, answering and grading are covered on two levels (#78); a change to them updates both:

- **WebSocket protocol tests** (`src/server/liveRun.db.test.ts`, `liveRunTeams.db.test.ts`, `liveRunGrading.db.test.ts`; part of `bun test`): most of the coverage. Each file starts the real server in its own process (`testing/testServer.ts`) and each test drives a fresh demo event as host, presenter, judge and teams. Run one with `bun test src/server/liveRun`.
- **Browser tests** (`e2e/*.e2e.ts`, `bun run test:e2e`): proof the pages are wired up. Playwright starts the server on port 4510 (`E2E_PORT`) against `POSTGRES_URL`; Chromium runs every test; WebKit (iPads) and Firefox run the tests tagged `@team` and `@grade` (`bun run test:e2e:smoke`, on the Mac before each release, not in CI: `docs/BROWSER_SUPPORT.md`). One test: `bun run test:e2e -g "offline"`; one file: `bun run test:e2e e2e/grading.e2e.ts`; watch it: `--headed`. First time: `bunx playwright install chromium webkit firefox`. A failure leaves screenshots and a trace in `test-results/` (`bunx playwright show-trace <trace.zip>`).

Helpers, also for throwaway checks while building a ticket:

- `src/server/testing/testEvent.ts`: `createTestEvent({ seconds, gracePeriod })` makes a fresh copy of the demo event (`demoEvent.ts`, which `db:seed` uses too) with its own owner, admin and judge (password `test-password`); as a script it prints one as JSON.
- `src/server/testing/liveRun.ts`: `openLiveRun(url, options)` connects host, presenter, judge and teams; `liveClient.ts` has `signIn`, `joinTeam`, `ApiClient` and `LiveClient` (`send` resolves with the ACK, `waitFor` a message, `sync` before checking something did not arrive).
- `e2e/helpers.ts`: the `event` fixture, `openRunPage`, `openPresenter`, `openGradePage`, `openEventPage`, `joinAsTeam`, and `RunHost` (`start`, `next`, `goTo(n, phase)`). Locate by role and text, wait on what the page shows, never on sleeps.

## Stack

- Bun 1.4 (pinned in `mise.toml`; Node is there only to evaluate `.railway/railway.ts`)
- Server: `Bun.serve` routes, Postgres through `import { sql } from 'bun'`
- Frontend: React 19, Valtio, Tailwind CSS 4 + daisyUI 5, bundled by Bun from the HTML entry points
- Formatting and linting: oxfmt and oxlint (single quotes, 120 columns, no trailing commas)

## Layout

- `src/server/index.ts`: the server. Spreads each `src/server/routes/*.ts` object into `Bun.serve({ routes })`; `fetch` handles the WebSocket upgrade, `/user-image/*`, and sends pages to the login, app, team or presenter bundle. The organizer app lives under `/app` (#80, `src/eventUrls.ts`); the old app URLs redirect there. Signed out, the login bundle serves sign-in (any app URL), `/signup`, `/forgot-password` and `/reset-password/<token>` as pages (`src/frontend/login/loginRouter.ts`).
- `src/server/routes/*.ts`: API routes, `export const fooRoutes: Routes = { '/api/foo/:id': { GET, POST, ... } }`. Type params with `BunRequest<'/api/foo/:id'>`.
- `src/server/webSocket.ts`: running an event live (host, presenter, team and judge connections). See `docs/WEBSOCKET_ARCHITECTURE.md`.
- `src/server/http/`: `route()` and its middlewares (`auth()`, `superAdmin()`, `eventRole(...)`, `json(schema)`, `rateLimit()`). Every API route uses it.
- `src/server/eventFile.ts`: the event file (CSV/TSV in sections) format, parser, validation and exporter; `services/eventFile.ts` imports (adding by default) and exports it.
- `src/server/utils/responses.ts`: `apiData(obj, headers?)` returns JSON with keys converted to camelCase (route() uses it for returned objects). API errors are thrown as HttpErrors (`badRequest`, `unauthorized`, `forbidden`, `notFound` from `src/server/http/route.ts`) and sent as `{ error: message }`.
- `src/server/services/*.ts`: the SQL, as functions shared by REST routes, the WebSocket and (later) the admin page. `services/permissions.ts` holds every permission check (`getEventRole`, `getEventForRoles(eventId, userId, MANAGER_ROLES)`). Services don't check permissions themselves; callers do.
- `src/frontend/{app,login,team,presenter}/`: one HTML entry point each. The organizer app routes with `useRouter` (a `Map` of path regex to page) in `src/frontend/app/App.tsx`; pages live in `src/frontend/app/pages/<feature>/`.
- `src/types.ts`: types shared by server and frontend, such as `ActiveItem` and the live run's WebSocket messages (`ServerMessage`, `HostClientMessage`, …).
- `site/`: the landing page at `/` (#81, `site/index.html`, hand-written; its images in `site/images/`, bundled by Bun) and the docs at `/docs` (#79), sharing `site/site.css`. Pages are Markdown in `site/docs/` (Starlight's syntax: `title`/`description` front matter, `:::tip` asides, images in `site/docs/images/`), the sidebar order is `site/nav.ts`, and `src/server/docs/` renders them with `Bun.markdown` into `site/layout.html`. Each page is also served as raw Markdown (`/docs/<page>.md`), and `/llms.txt` lists them for AI assistants (#83).
- `migrations/`: the schema. `scripts/`: dev database scripts. `.railway/railway.ts`: Railway infrastructure.

## Conventions

- Import from `src/` with the `@/` alias, including assets (`@/assets/...`).
- Queries are tagged templates: `` await sql`SELECT ... WHERE id = ${id}` `` (values are parameters, never string concatenation). Use `sql.begin(async (tx) => ...)` for transactions. Rows come back snake_case; `apiData` camelCases them.
- Write API handlers with `route()`: `PATCH: route(eventRole('owner', 'admin'), json(Schema), async ({ event, body }) => ...)`. `eventRole` and `superAdmin` sign the user in themselves; use `auth()` when no event is involved. Roles (`permissions.role_id`) are `owner`, `admin` and `judge`. Validate bodies with Zod schemas through `json()`. Return an object (sent with `apiData`) or a `Response`; `throw notFound(...)`/`badRequest(...)`/`forbidden(...)` for errors. Unexpected errors become a logged 500 with a request id.
- Sessions expire 30 days after their last use; `getSession` and `auth()` both enforce it.
- IDs are `Bun.randomUUIDv7()` strings. Passwords use `Bun.password.hash` / `Bun.password.verify`.
- Frontend state: each feature has a Valt class holding a Valtio `proxy` store, created with `useMemo(init, [])`, provided through a React context (`useFooValt()`), and read with `useSnapshot(valt.store)`. Methods mutate the store directly.
- UI is daisyUI 5 components on Tailwind 4. Before writing or changing UI, read `docs/daisyui.md` (the daisyUI reference for agents).
- Browsers (#22, `docs/BROWSER_SUPPORT.md`): use web features that are Baseline "widely available"; if one isn't, ask before using it whether to add a fallback.
- Contrast: all text, icons and controls stay readable (WCAG AA, 4.5:1 for text). Muted text goes no fainter than `text-base-content/60` (or `opacity-60`); never fade something that's still meant to be read or clicked. A `*-content` colour belongs on its own background (`text-warning-content` on `bg-warning`), never on the page; for a warning use a daisyUI `alert-warning` or `badge-warning`, not yellow text. Check new UI's contrast in the browser (computed colours) before calling it done.
- Question types: `P` points (judge-graded; the event file still reads the old `PG`/`PS` as `P`), `TF` true/false (one answer for every language, in `questions.true_false_answer`; its translations carry none), `FB` fill in the blank (1 point per blank, set by the server; blanks are 2+ underscores in the prompt; one answer part per blank, separated by commas (or `|` when the key has one; one blank is one part; team answers join theirs with `' | '`), and every language has the same number of blanks: `src/fillInTheBlank.ts`).
- Grading: `src/autoGrade.ts` grades TF and FB answers as they're saved (`answers.auto_points_awarded`; case, accents, punctuation and spaces ignored) and regrades when the key changes. A judge's `points_awarded` always wins; results use `COALESCE(points_awarded, auto_points_awarded, 0)`.

## Database

- To change the schema, add the next file in `migrations/` (e.g. `0002_add_team_color.sql`). Never edit a migration that has already run. Each file runs in a transaction and is recorded in `schema_migrations`.
- Railway runs `bun run migrate` before every deploy; a failing migration stops the deploy.
- `db:reset` and `db:seed` refuse anything but a local database, including the Railway tunnels (staging on localhost:15432, production on localhost:15433). `mise run db:seed:staging` seeds staging, reading the demo password from 1Password (`op read`); never print it.

## Environments and deploys

- Railway deploys the `staging` branch to staging (https://runpbe-staging.up.railway.app) and `main` to production, each only after CI passes. Work reaches production by merging `staging` into `main`.
- `.railway/railway.ts` describes the Railway project. It is not applied on deploy: preview with `railway config plan --environment <env>` and apply by hand. Anything removed from the file can be deleted on apply. Apply a change to production only once `main` has the code it depends on.
- Secrets live in Railway variables and in the git-ignored `.env`; never commit them. The repo is public.
- `GET /api/health` (checks the database) is Railway's deploy health check.
- Email (#20, `src/server/email.ts`): Resend's HTTPS API (Railway blocks SMTP), from `no-reply@mail.runpbe.com` (DNS at Porkbun). Each environment's `RESEND_API_KEY` is a send-only key for that domain. Without the key (local dev) or under tests, emails are printed to the server log instead; tests read them from there. `users.email_verified_at` records when an email was proved (signup code, a code in the app's confirm/change pop-up, or an emailed reset link used); NULL accounts get a banner outside Run and Grade, and an admin's email edit clears it. The email changes only with a code (`/api/users/me/email`). `bun scripts/check-emails.ts` lists unconfirmed emails that are almost certainly wrong.

## Docs

- `docs/PBE_2027_PLAN.md`: the modernization plan; each item is a GitHub issue on the "PBE 2027" project.
- `docs/QUESTIONS_IMPORT_API.md` and `docs/event-example.csv`: the event file format and its import/export API.
- `docs/WEBSOCKET_ARCHITECTURE.md`: the live event protocol.
- `docs/BROWSER_SUPPORT.md`: supported browsers, the out-of-date notice, and the iPad check before an event season (#22).
- `docs/TEAM_CONNECTION_ARCHITECTURE.md`: team devices online/offline, taking a team over, and what teams and hosts see when the connection is slow or gone (#110).
