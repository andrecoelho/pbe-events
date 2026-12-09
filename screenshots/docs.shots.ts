// The docs' screenshots (#85): one of each page's screen, at the narrowest window that shows it whole (nothing stacked
// or collapsed) and just tall enough that nothing scrolls, and close-ups of the parts a section talks about.
import type { Browser, Page } from '@playwright/test';
import {
  expect,
  joinAsTeam,
  openEventPage,
  openGradePage,
  openPresenter,
  openRunPage,
  questionHeading,
  RunHost,
  runControl,
  signedInPage,
  test
} from '../e2e/helpers';
import type { TestEvent } from '../src/server/testing/testEvent';
import { fitHeight, saveShot } from './save';

test.use({ eventOptions: { name: 'Demo Event', gracePeriod: 2 } });

// The organizer app's pages lay themselves out in full from 1024px (Tailwind's lg); 1280 is a common laptop.
const APP_WIDTH = 1280;
// The Run page shows the outline, the screen and the run settings side by side from 102rem.
const RUN_WIDTH = 1632;
// The presenter screen and team pages scale to the window: a 16:9 projector, a laptop.
const PROJECTOR = { width: 1280, height: 720 };
const LAPTOP = { width: 1280, height: 800 };

const shot = (name: string) => `site/docs/images/${name}.webp`;

// The Run page at its full width, outline open.
async function openWideRunPage(browser: Browser, event: TestEvent) {
  const page = await openRunPage(browser, event);

  await page.setViewportSize({ width: RUN_WIDTH, height: 1000 });
  await page.reload();
  await expect(runControl(page)).toHaveText(/In control|Observing/);
  await expect(page.getByRole('button', { name: 'Hide the outline' })).toBeVisible();

  return page;
}

async function shootAppPage(browser: Browser, page: Page, name: string) {
  await fitHeight(page, APP_WIDTH);
  await saveShot(browser, page, shot(name));
}

test('events: the event home page', async ({ browser, event }) => {
  const page = await signedInPage(browser, event.owner, `/app/events/${event.id}`);

  await expect(page.getByLabel('Ready').first()).toBeVisible();
  await shootAppPage(browser, page, 'event-home');
});

test('languages page', async ({ browser, event }) => {
  const page = await openEventPage(browser, event, 'languages');

  await expect(page.getByText('Español').first()).toBeVisible();
  await shootAppPage(browser, page, 'languages-page');
});

test('teams page', async ({ browser, event }) => {
  const page = await openEventPage(browser, event, 'teams');

  await expect(page.getByText('Águilas').first()).toBeVisible();
  await shootAppPage(browser, page, 'teams-page');
});

// A 90-question event, a real event's size, whose judge grades questions 1–40 and 51–85: the Coverage gaps panel marks the rest.
test.describe(() => {
  test.use({ eventOptions: { name: 'Demo Event', questions: 90 } });

  test('permissions page', async ({ browser, event }) => {
    const page = await openEventPage(browser, event, 'permissions');

    await page.getByRole('button', { name: 'Add an assignment for Test Judge' }).click();
    await expect(page.getByLabel('Questions', { exact: true })).toBeFocused();
    await page.keyboard.type('1-40, 51-85');
    await expect(page.getByRole('button', { name: 'Question 85', pressed: true })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Escape');

    const gaps = page.getByRole('complementary', { name: 'Coverage gaps' });

    await expect(gaps.getByRole('status')).toHaveText('Question 41: no judge for all teams');
    await shootAppPage(browser, page, 'permissions-page');
    await saveShot(browser, gaps, shot('coverage-gaps'));
  });
});

// The Run page, its close-ups, the presenter screen and the team pages, all during one run of the demo event, with
// the run settings' defaults (test events have no grace period).
test('run page, presenter and team devices', async ({ browser, event }) => {
  test.slow();

  const run = await openWideRunPage(browser, event);
  const host = new RunHost(run);
  const presenter = await openPresenter(browser, event);
  const eagles = await joinAsTeam(browser, event, 1);
  const lions = await joinAsTeam(browser, event, 2);
  const aguilas = await joinAsTeam(browser, event, 3);

  await presenter.setViewportSize(PROJECTOR);
  for (const team of [eagles, lions, aguilas]) await team.setViewportSize(LAPTOP);

  // Question 1 open, two teams answered: the Run page and the presenter screen.
  await host.start();
  await host.goTo(1, 'prompt');
  await eagles.getByPlaceholder('Type your answer here...').fill('Ten days');
  await aguilas.getByPlaceholder('Type your answer here...').fill('Diez días');
  await expect(run.locator('div').filter({ hasText: /^2 answered$/ })).toBeVisible();
  await expect(eagles.getByRole('status')).toHaveText('Saved');

  await fitHeight(run, RUN_WIDTH);
  await saveShot(browser, run, shot('run-page'));
  await saveShot(browser, run.locator('footer > div').first(), shot('run-buttons'));
  await saveShot(browser, run.locator('footer > div').last(), shot('run-timer'));
  await saveShot(browser, run.locator('.card').filter({ hasText: 'CONNECTION STATUS' }), shot('run-teams'));
  await saveShot(browser, run.getByRole('region', { name: 'Run settings' }), shot('run-settings'));

  await expect(questionHeading(presenter, 1)).toBeVisible();
  await saveShot(browser, presenter, shot('presenter'));
  await saveShot(browser, eagles, shot('team-answer'));

  // Question 3, True/False, on a team's device.
  await host.goTo(3, 'prompt');
  await eagles.getByRole('button', { name: 'True' }).click();
  await expect(eagles.getByRole('status')).toHaveText('Saved');
  await saveShot(browser, eagles, shot('team-true-false'));

  // Its answer step: the correct answer beside the team's, and Challenge Question.
  await host.goTo(3, 'answer');
  await expect(eagles.getByRole('button', { name: 'Challenge Question' })).toBeVisible();
  await saveShot(browser, eagles, shot('team-answer-step'));
  await expect(presenter.getByRole('heading', { name: 'Answers:' })).toBeVisible();
  await saveShot(browser, presenter, shot('presenter-answer'));

  // A team whose internet goes down mid-question.
  await host.goTo(4, 'prompt');
  await lions.context().setOffline(true);
  await expect(lions.getByText('Your internet is down.')).toBeVisible();
  await saveShot(browser, lions, shot('team-offline'));
  await lions.context().setOffline(false);

  // The event paused, with a countdown.
  await run.getByRole('button', { name: 'Pause', exact: true }).click();
  await run.getByLabel('Countdown, minutes and seconds').fill('10:00');
  await run.getByRole('button', { name: 'Start countdown' }).click();
  await expect(run.getByRole('button', { name: 'Pause countdown' })).toBeVisible();
  await fitHeight(run, RUN_WIDTH);
  // The pause message and its countdown, in the run settings.
  await saveShot(
    browser,
    run.getByRole('heading', { name: 'Pause message' }).locator('xpath=../..'),
    shot('run-pause'),
    {
      padding: 6
    }
  );
  // The outline, with questions 1 and 3 locked and answered.
  await saveShot(browser, run.getByRole('navigation', { name: 'Event outline' }), shot('run-outline'));
});

test('team devices: joining', async ({ browser }) => {
  const page = await browser.newPage({ viewport: LAPTOP });

  await page.goto('/event-run/team');
  await expect(page.getByRole('heading', { name: 'Join your team' })).toBeVisible();
  await saveShot(browser, page, shot('team-join'));
});

// The Grade page of a 90-question event, after teams answer questions 1, 3 and 4.
test.describe(() => {
  test.use({ eventOptions: { name: 'Demo Event', questions: 90 } });

  test('grade page', async ({ browser, event }) => {
    test.slow();

    const host = new RunHost(await openRunPage(browser, event));
    const teams = [
      await joinAsTeam(browser, event, 1),
      await joinAsTeam(browser, event, 2),
      await joinAsTeam(browser, event, 3)
    ];
    const [eagles, lions, aguilas] = teams as [Page, Page, Page];
    const answered = (n: number) => host.page.getByText(`${n} answered`, { exact: true });

    await host.start();
    await host.goTo(1, 'prompt');
    await eagles.getByPlaceholder('Type your answer here...').fill('Ten days');
    await lions.getByPlaceholder('Type your answer here...').fill('Seven days');
    await aguilas.getByPlaceholder('Type your answer here...').fill('Diez días');
    await expect(answered(3)).toBeVisible();

    await host.goTo(3, 'prompt');
    await eagles.getByRole('button', { name: 'True' }).click();
    await lions.getByRole('button', { name: 'False' }).click();
    await aguilas.getByRole('button', { name: 'True' }).click();
    await expect(answered(3)).toBeVisible();

    await host.goTo(4, 'prompt');
    for (const [page, names] of [
      [eagles, ['Shadrach', 'Meshach', 'Abednego']],
      [lions, ['Shadrach', 'Misael', 'Abednego']],
      [aguilas, ['Sadrac', 'Mesac', 'Abed-nego']]
    ] as const) {
      for (const [i, name] of names.entries()) await page.getByRole('textbox').nth(i).fill(name);
    }
    await expect(answered(3)).toBeVisible();
    // Moving on locks question 4.
    await host.goTo(5, 'reading');

    // The judge grades question 1 (Points): only Eagles right.
    const judge = await openGradePage(browser, event);
    const row = (team: number) =>
      judge.getByRole('row').filter({ has: judge.getByRole('cell', { name: String(team), exact: true }) });

    await judge.getByRole('button', { name: 'Question 1', exact: true }).click();
    await expect(judge.getByText('Question #1')).toBeVisible();
    await row(1).getByRole('button', { name: 'Mark Answer as Correct' }).click();
    await row(2).getByRole('button', { name: 'Mark Answer as Incorrect' }).click();
    await row(3).getByRole('button', { name: 'Mark Answer as Incorrect' }).click();

    // Question 4 (fill in the blank): automatic grades waiting for a judge.
    await judge.getByRole('button', { name: 'Question 4', exact: true }).click();
    await expect(judge.getByText('Question #4')).toBeVisible();
    await expect(row(2).getByText('auto 2')).toBeVisible();
    await fitHeight(judge, APP_WIDTH);
    await saveShot(browser, judge, shot('grade-page'));
  });
});

// Results: a completed event with 12 teams, four in each place.
test.describe(() => {
  test.use({ eventOptions: { name: 'Demo Event', results: true } });

  test('results page', async ({ browser, event }) => {
    const page = await openEventPage(browser, event, 'results');
    const table = page.getByRole('table', { name: 'Team results' });

    await expect(table.getByRole('row')).toHaveCount(13);
    for (const place of ['1st', '2nd', '3rd']) await expect(table.getByText(`${place} · `)).toHaveCount(4);
    await shootAppPage(browser, page, 'results-page');
  });
});
