// Shared helpers for the browser tests (#78), also handy for throwaway checks while building a ticket and for the
// doc screenshots (#85). Each person is a separate browser context, as on separate devices:
//
//   import { test, expect } from './helpers';
//
//   test('…', async ({ browser, event }) => {
//     const host = await openRunPage(browser, event);          // the owner, signed in, on the Run page
//     const presenter = await openPresenter(browser, event);   // the admin, on the presenter screen
//     const team = await joinAsTeam(browser, event, 1);         // team 1 joined with its code, on the team page
//     const judge = await openGradePage(browser, event);       // the judge, on the Grade page
//   });
//
// `event` is a fresh copy of the demo event (src/server/testing/testEvent.ts: 5 questions — 1 and 2 Points,
// 3 True/False, 4 and 5 Fill in the blank — 3 teams, 3 slides before question 1 (the title, a welcome and the rules),
// an owner, an admin and a judge; `eventOptions: { pauseBefore: n }` adds a pause slide and a "get ready" slide before
// question n, #25), deleted after the
// test. Set its timers with `test.use({ eventOptions: { seconds: 3 } })`, its run settings (#23) with
// `eventOptions: { settings: { autoLock: false } }`. Wait on what the page shows
// (expect(...).toBeVisible()), never on fixed sleeps.
import { test as base, expect, type Browser, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import type { TestEvent, TestEventOptions } from '../src/server/testing/testEvent';

export { expect };

// Playwright runs in Node, which can't load the server's `bun` database client, so a Bun process makes the event.
function bun(...args: string[]) {
  return execFileSync('bun', ['src/server/testing/testEvent.ts', ...args], { encoding: 'utf8' });
}

export function createEvent(options: TestEventOptions = {}): TestEvent {
  const args = [
    ...(options.name === undefined ? [] : ['--name', options.name]),
    ...(options.seconds === undefined ? [] : ['--seconds', String(options.seconds)]),
    ...(options.gracePeriod === undefined ? [] : ['--grace', String(options.gracePeriod)]),
    ...(options.settings === undefined ? [] : ['--settings', JSON.stringify(options.settings)]),
    ...(options.pauseBefore === undefined ? [] : ['--pause-before', String(options.pauseBefore)]),
    ...(options.pauseSeconds === undefined ? [] : ['--pause-seconds', String(options.pauseSeconds)]),
    ...(options.showcase ? ['--showcase'] : []),
    ...(options.results ? ['--results'] : []),
    ...(options.questions === undefined ? [] : ['--questions', String(options.questions)])
  ];

  return JSON.parse(
    bun(...args)
      .trim()
      .split('\n')
      .pop()!
  );
}

export function deleteEvent(event: TestEvent) {
  bun('--delete', event.id);
}

export const test = base.extend<{ eventOptions: TestEventOptions; event: TestEvent }>({
  eventOptions: [{}, { option: true }],
  event: async ({ eventOptions }, use) => {
    const event = createEvent(eventOptions);

    await use(event);
    deleteEvent(event);
  }
});

// Every context gets its own client address: the server rate-limits joining and signing in per address
// (it trusts X-Real-IP, set by Railway's proxy).
let ip = 1;
const nextIp = () => `10.78.${(ip >> 8) & 255}.${ip++ & 255}`;

async function newPage(browser: Browser) {
  const context = await browser.newContext({ extraHTTPHeaders: { 'X-Real-IP': nextIp() } });

  return context.newPage();
}

// A page signed in as the user (through the API, like the login form), at `path`.
export async function signedInPage(browser: Browser, user: { email: string; password: string }, path: string) {
  const page = await newPage(browser);
  const res = await page.request.post('/api/login', { data: { email: user.email, password: user.password } });

  expect(res.ok(), `sign in as ${user.email}`).toBe(true);
  await page.goto(path);

  return page;
}

// The owner on the Run page, connected. The first Run page of an event controls the run; later ones observe (#93).
export async function openRunPage(browser: Browser, event: TestEvent) {
  const page = await signedInPage(browser, event.owner, `/app/events/${event.id}/run`);

  // Connected once it says whether it's in control.
  await expect(runControl(page)).toHaveText(/In control|Observing/);

  return page;
}

// Whether this Run page controls the run or observes it, and who is in control (#93).
export const runControl = (page: Page) => page.getByRole('status', { name: 'Run control' });

// The admin on the presenter screen. It shows only the logo until the run starts; check what it shows next.
export async function openPresenter(browser: Browser, event: TestEvent) {
  return signedInPage(browser, event.admin, `/event-run/presenter?eventId=${event.id}`);
}

// The judge on the Grade page, connected.
export async function openGradePage(browser: Browser, event: TestEvent) {
  const page = await signedInPage(browser, event.judge, `/app/events/${event.id}/grade`);

  await expect(page.getByRole('region', { name: 'My grading' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Previous' })).toBeEnabled();

  return page;
}

// The owner on another page of the event: 'results', 'questions', ….
export async function openEventPage(browser: Browser, event: TestEvent, section: string) {
  return signedInPage(browser, event.owner, `/app/events/${event.id}/${section}`);
}

// Team `number` (1-based) joins with its code's link (/join/CODE) on a new device and lands on the team page.
export async function joinAsTeam(browser: Browser, event: TestEvent, number: number) {
  const team = event.teams[number - 1]!;
  const page = await newPage(browser);

  await page.goto(`/join/${team.joinCode}`);
  // Retries until the join page's redirect lands (WebKit's waitForURL can fail with "Frame load interrupted").
  await expect(page).toHaveURL(/\/event-run\/team$/);
  await expect(page.getByText(`Team: ${team.name}`)).toBeVisible();

  return page;
}

export type Phase = 'reading' | 'prompt' | 'answer';

// Text each of the demo event's slides shows (#25: the title is the first slide).
export const SLIDE_TEXT = ['PATHFINDER BIBLE EXPERIENCE', 'Welcome to the Demo Event', 'One answer per team'];

// The host stepping through the run on the Run page, as the Start and Next buttons do: the three slides (the first is
// the title), then each question's reading, prompt and answer (an event without a pause slide). Each step waits until the Run page shows the new item.
//
//   const host = new RunHost(await openRunPage(browser, event));
//   await host.start();                 // the title slide
//   await host.goTo(3, 'prompt');       // question 3 open for answers
//
// Another event's opening slides: pass a piece of each slide's text (`new RunHost(page, ['…', '…'])`).
export class RunHost {
  // The item on screen, as an index into the run's items (-1 before the start).
  private index = -1;

  constructor(
    readonly page: Page,
    private readonly slideText: readonly string[] = SLIDE_TEXT
  ) {}

  async start() {
    await this.page.getByRole('button', { name: 'Start', exact: true }).click();
    this.index = 0;
    await this.expectItem();
  }

  // One step forward. A question still open for answers has its timer removed first, so Next is allowed.
  async next() {
    const removeTimer = this.page.getByRole('button', { name: 'Remove Timer' });

    if (this.item().phase === 'prompt' && (await removeTimer.isVisible())) {
      await removeTimer.click();
      await expect(timer(this.page)).toHaveAccessibleName('No time limit');
    }

    await expect(this.page.getByRole('button', { name: 'Next' })).toBeEnabled();
    await this.page.getByRole('button', { name: 'Next' }).click();
    this.index++;
    await this.expectItem();
  }

  // Steps forward to question `number` (1-based) in `phase`.
  async goTo(number: number, phase: Phase) {
    const target = this.slideText.length + (number - 1) * 3 + ['reading', 'prompt', 'answer'].indexOf(phase);

    while (this.index < target) await this.next();
  }

  private item(index = this.index): { kind: 'slide' | 'question'; number: number; phase?: Phase } {
    if (index < this.slideText.length) return { kind: 'slide', number: index + 1 };

    const n = index - this.slideText.length;

    return {
      kind: 'question',
      number: Math.floor(n / 3) + 1,
      phase: (['reading', 'prompt', 'answer'] as const)[n % 3]
    };
  }

  private async expectItem() {
    const item = this.item();
    // The live screen, not the event outline beside it (#24), which repeats slide and question text.
    const page = this.page.getByRole('region', { name: 'On screen' });

    if (item.kind === 'slide') {
      await expect(page.getByText(this.slideText[item.number - 1]!)).toBeVisible();
    } else {
      await expect(questionHeading(page, item.number)).toBeVisible();

      const restartTimer = this.page.getByRole('button', { name: 'Restart Timer' });

      if (item.phase === 'prompt') {
        await expect(restartTimer).toBeVisible();
      } else if (item.phase === 'answer') {
        await expect(page.getByRole('heading', { name: 'Answers:' })).toBeVisible();
      } else {
        await expect(restartTimer).toBeHidden();
        await expect(page.getByRole('heading', { name: 'Answers:' })).toBeHidden();
      }
    }
  }
}

// The "Question #N" heading the presenter, team and Run screens show in every phase of question `number`.
export const questionHeading = (page: Page | Locator, number: number) =>
  page.getByRole('heading', { name: new RegExp(`^Question #${number}$`, 'i') });

// The question timer on a screen ("3 seconds left", "Locked", "No time limit").
export const timer = (page: Page) => page.getByRole('timer');
