// A fresh copy of the demo event for one test (src/server/testing/demoEvent.ts), with an owner, an admin and a
// judge, each a new user. Every id is new, so tests don't share data and can run on a database in use (your local
// one) or an empty one (CI). Run as a script it prints the event as JSON, for the browser tests (Playwright runs
// in Node, which has no `bun` module): `bun src/server/testing/testEvent.ts [--seconds 3] [--grace 0]
// [--settings '{"autoLock":false}'] [--questions 30] [--showcase] [--results]`, and `--delete <event id>` deletes one.
//
// Local test values only: every test user's password is TEST_PASSWORD.
import type { RunSettingsUpdate } from '@/runSettings';
import { demoQuestions, insertDemoEvent, DEMO_SLIDES, DEMO_TEAMS } from '@/server/testing/demoEvent';
import { isLocalDatabase } from '@/server/testing/localDatabase';
import { SHOWCASE_OPENING_SLIDES } from '@/server/testing/showcaseEvent';
import { sql, type TransactionSQL } from 'bun';

export const TEST_PASSWORD = 'test-password';

export type TestUser = { id: string; email: string; password: string; role: 'owner' | 'admin' | 'judge' };

export type TestEvent = {
  id: string;
  name: string;
  owner: TestUser;
  admin: TestUser;
  judge: TestUser;
  // In number order; team 3 answers in Spanish.
  teams: { id: string; number: number; name: string; languageCode: string; joinCode: string }[];
  // In number order: 1 and 2 Points, 3 True/False, 4 Fill in the blank (3 blanks), 5 Fill in the blank (1 blank).
  questionIds: string[];
  // The slides before question 1 (#25): the title, the welcome and the rules.
  slideIds: string[];
  // With `pauseBefore`: the pause slide and the "get ready" slide after it.
  pauseSlideId: string | null;
  readySlideId: string | null;
};

export type TestEventOptions = {
  // The event's name (default `Test Event` and a few characters of its id); the doc screenshots use the demo's name.
  name?: string;
  // Every question's time limit (default 30 s); short timers keep timer tests quick.
  seconds?: number;
  // The run's grace period in seconds (default 0).
  gracePeriod?: number;
  // Other run settings (#23); the rest keep their defaults.
  settings?: RunSettingsUpdate;
  // A pause slide (#25) before this question number, counting down `pauseSeconds` (default 300; 0: none).
  pauseBefore?: number;
  pauseSeconds?: number;
  // The showcase event's 30 questions and slides instead of the demo's (showcaseEvent.ts), for the landing page's
  // screenshot. questionIds and slideIds then list the first five questions and the opening slides.
  showcase?: boolean;
  // A completed run for the Results page's screenshot: 90 questions (a real event's size), 12 teams (the demo's three first) and every
  // answer graded by the judge, four teams in each place.
  results?: boolean;
  // How many questions (default the demo's five; more repeat them). questionIds still lists the first five.
  questions?: number;
};

// With `results`: the teams after the demo's three, and each team's points out of the 90 questions' 180, four teams
// in each place (90%+, 80%+, under 80%).
const RESULTS_TEAMS = [
  { name: 'Falcons', language: 'en' },
  { name: 'Leones', language: 'es' },
  { name: 'Bears', language: 'en' },
  { name: 'Hawks', language: 'en' },
  { name: 'Halcones', language: 'es' },
  { name: 'Wolves', language: 'en' },
  { name: 'Owls', language: 'en' },
  { name: 'Tigres', language: 'es' },
  { name: 'Foxes', language: 'en' }
] as const;
const RESULTS_POINTS = [174, 139, 157, 168, 147, 106, 165, 130, 151, 118, 162, 144];
const RESULTS_QUESTIONS = 90;

let passwordHash: Promise<string> | undefined;

export async function createTestEvent(options: TestEventOptions = {}): Promise<TestEvent> {
  if (!isLocalDatabase()) {
    throw new Error('Test events are only created on a local database (POSTGRES_URL)');
  }

  passwordHash ??= Bun.password.hash(TEST_PASSWORD);

  const hash = await passwordHash;
  const key = Bun.randomUUIDv7();
  const prefix = `test-${key}`;
  const eventId = `${prefix}-event`;
  const name = options.name ?? `Test Event ${key.slice(-6)}`;

  const users = (['owner', 'admin', 'judge'] as const).map((role) => ({
    id: `${prefix}-${role}`,
    email: `${role}-${key}@example.com`,
    password: TEST_PASSWORD,
    role
  }));

  await sql.begin(async (tx) => {
    for (const user of users) {
      await tx`
        INSERT INTO users (id, email, password, first_name, last_name, email_verified_at)
        VALUES (${user.id}, ${user.email}, ${hash}, 'Test', ${user.role[0]!.toUpperCase() + user.role.slice(1)}, CURRENT_TIMESTAMP)
      `;
    }

    await insertDemoEvent(tx, {
      eventId,
      prefix,
      ownerId: users[0]!.id,
      name,
      seconds: options.seconds,
      pauseBefore: options.pauseBefore,
      pauseSeconds: options.pauseSeconds,
      showcase: options.showcase,
      questionCount: options.results ? RESULTS_QUESTIONS : options.questions,
      settings: { ...options.settings, gracePeriod: options.gracePeriod ?? options.settings?.gracePeriod ?? 0 }
    });

    for (const user of users.slice(1)) {
      await tx`INSERT INTO permissions (user_id, event_id, role_id) VALUES (${user.id}, ${eventId}, ${user.role})`;
    }

    if (options.results) await insertResults(tx, eventId, prefix, users[2]!.id);
  });

  const codes = await sql`SELECT id, join_code FROM teams WHERE event_id = ${eventId}`;
  const joinCode = (id: string) => codes.find((row: { id: string }) => row.id === id).join_code as string;

  return {
    id: eventId,
    name,
    owner: users[0]!,
    admin: users[1]!,
    judge: users[2]!,
    teams: DEMO_TEAMS.map((team) => {
      const id = `${prefix}-team-${team.number}`;

      return { id, number: team.number, name: team.name, languageCode: team.language, joinCode: joinCode(id) };
    }),
    questionIds: [1, 2, 3, 4, 5].map((n) => `${prefix}-question-${n}`),
    slideIds: (options.showcase ? SHOWCASE_OPENING_SLIDES : DEMO_SLIDES).map((_, i) => `${prefix}-slide-${i + 1}`),
    pauseSlideId: options.pauseBefore === undefined ? null : `${prefix}-pause`,
    readySlideId: options.pauseBefore === undefined ? null : `${prefix}-ready`
  };
}

// The `results` option's extra teams and graded answers, and the run completed.
async function insertResults(tx: TransactionSQL, eventId: string, prefix: string, judgeId: string) {
  for (const [i, team] of RESULTS_TEAMS.entries()) {
    const number = DEMO_TEAMS.length + i + 1;

    await tx`
      INSERT INTO teams (id, number, name, event_id, language_id)
      VALUES (${`${prefix}-team-${number}`}, ${number}, ${team.name}, ${eventId}, ${`${prefix}-lang-${team.language}`})
    `;
  }

  const languages = [...DEMO_TEAMS.map((team) => team.language), ...RESULTS_TEAMS.map((team) => team.language)];
  const questions = demoQuestions(RESULTS_QUESTIONS);

  for (const [t, points] of RESULTS_POINTS.entries()) {
    // The points the team misses, taken from its questions in turn, starting at a different question for each team.
    const lost = questions.map(() => 0);
    let missing = questions.reduce((sum, question) => sum + question.maxPoints, 0) - points;

    for (let i = 0; missing > 0; i++) {
      const q = (i + t * 5) % questions.length;
      const take = Math.min(missing, questions[q]!.maxPoints - lost[q]!);

      lost[q]! += take;
      missing -= take;
    }

    for (const [q, question] of questions.entries()) {
      const awarded = question.maxPoints - lost[q]!;
      const language = languages[t]!;
      const translation = question[language];
      const answer =
        question.type === 'TF'
          ? String(awarded > 0 === (translation.answer === 'true'))
          : awarded === question.maxPoints
            ? translation.answer
            : '?';

      await tx`
        INSERT INTO answers (id, answer, points_awarded, question_id, team_id, translation_id, graded_by, graded_at)
        VALUES (
          ${Bun.randomUUIDv7()}, ${answer}, ${awarded}, ${`${prefix}-question-${q + 1}`}, ${`${prefix}-team-${t + 1}`},
          ${`${prefix}-question-${q + 1}-${language}`}, ${judgeId}, CURRENT_TIMESTAMP
        )
      `;
    }
  }

  await tx`UPDATE runs SET status = 'completed' WHERE event_id = ${eventId}`;
}

// Deletes a test event (which cascades to everything in it) and its users.
export async function deleteTestEvent(event: TestEvent | string) {
  const eventId = typeof event === 'string' ? event : event.id;
  const prefix = eventId.replace(/-event$/, '');

  if (!prefix.startsWith('test-') || prefix === eventId) {
    throw new Error(`Not a test event: ${eventId}`);
  }

  await sql`DELETE FROM events WHERE id = ${eventId}`;
  await sql`DELETE FROM users WHERE id IN ${sql([`${prefix}-owner`, `${prefix}-admin`, `${prefix}-judge`])}`;
}

if (import.meta.main) {
  const arg = (name: string) => {
    const i = process.argv.indexOf(name);

    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const number = (name: string) => (arg(name) === undefined ? undefined : Number(arg(name)));
  const toDelete = arg('--delete');

  if (toDelete) {
    await deleteTestEvent(toDelete);
  } else {
    console.log(
      JSON.stringify(
        await createTestEvent({
          name: arg('--name'),
          seconds: number('--seconds'),
          gracePeriod: number('--grace'),
          pauseBefore: number('--pause-before'),
          pauseSeconds: number('--pause-seconds'),
          showcase: process.argv.includes('--showcase'),
          results: process.argv.includes('--results'),
          questions: number('--questions'),
          settings: arg('--settings') === undefined ? undefined : JSON.parse(arg('--settings')!)
        })
      )
    );
  }

  await sql.end();
}
