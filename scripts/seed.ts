// Adds a demo user and a demo event to the local database, for trying the app, doc screenshots and browser tests.
// Run with `bun run db:seed` (after `bun run migrate` or `bun run db:reset`) on a local database,
// or `mise run db:seed:staging` on staging. Never production.
// Running it again replaces the demo user and event with fresh copies; nothing else is touched.
//
// Demo sign-in:
//   email:    demo@example.com
//   password: demo-password locally (a test value for local development only);
//             on staging, set once from SEED_DEMO_PASSWORD (kept in a password manager, not the repo).
//             Later staging runs keep the existing password unless SEED_DEMO_PASSWORD is set again.
// The demo user is a super admin, so the admin page (/admin) can be tried and tested.
import { sql } from 'bun';
import { DEMO_SLIDES, DEMO_TEAMS, insertDemoEvent } from '@/server/testing/demoEvent';

const QUESTION_COUNT = 90;
import { requireLocalDatabase, requireStagingTunnel } from './local-db';

export const DEMO_EMAIL = 'demo@example.com';
export const DEMO_PASSWORD = 'demo-password';

const staging = process.argv.includes('--staging');
const target = staging ? requireStagingTunnel('db:seed') : requireLocalDatabase('db:seed');
const password = staging ? process.env.SEED_DEMO_PASSWORD : DEMO_PASSWORD;

const userId = 'seed-user-demo';
const eventId = 'seed-event-demo';

// On staging without SEED_DEMO_PASSWORD, keep the demo user's current password.
const [current] = await sql`SELECT password FROM users WHERE id = ${userId}`;
const passwordHash = password ? await Bun.password.hash(password) : current?.password;

if (!passwordHash) {
  console.error('The demo user does not exist yet: set SEED_DEMO_PASSWORD (for this run only) to create it.');
  process.exit(1);
}

// Don't take over a real account that happens to use the demo email.
const [existing] = await sql`SELECT id FROM users WHERE email = ${DEMO_EMAIL} AND id <> ${userId}`;

if (existing && staging) {
  console.error(`${DEMO_EMAIL} is already a real account on staging; not replacing it.`);
  process.exit(1);
}

await sql.begin(async (tx) => {
  // Replace any earlier copy. Deleting the event cascades to everything in it.
  await tx`DELETE FROM events WHERE id = ${eventId}`;
  await tx`DELETE FROM users WHERE id = ${userId} OR email = ${DEMO_EMAIL}`;

  await tx`
    INSERT INTO users (id, email, password, first_name, last_name, is_super_admin, email_verified_at)
    VALUES (${userId}, ${DEMO_EMAIL}, ${passwordHash}, 'Demo', 'Organizer', true, CURRENT_TIMESTAMP)
  `;
  await insertDemoEvent(tx, {
    eventId,
    prefix: 'seed',
    ownerId: userId,
    questionCount: QUESTION_COUNT,
    pauseBefore: 46
  });
});

console.log(
  `Seeded ${target}: ${DEMO_EMAIL} owns "Demo Event" (${QUESTION_COUNT} questions, ${DEMO_TEAMS.length} teams, ${DEMO_SLIDES.length + 2} slides, a pause before question 46)`
);
await sql.end();
