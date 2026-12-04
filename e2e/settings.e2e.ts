// The run's settings in the browser (#23): shown and changed on the Run page, live on every host screen, and what
// they change for the next question. Each setting's effect on the protocol: src/server/liveRun.db.test.ts.
import {
  expect,
  joinAsTeam,
  openGradePage,
  openPresenter,
  openRunPage,
  questionHeading,
  RunHost,
  test,
  timer
} from './helpers';
import type { Page } from '@playwright/test';

const settingsArea = (page: Page) => page.getByRole('region', { name: 'Run settings' });
const toggle = (page: Page, name: string) => settingsArea(page).getByRole('checkbox', { name });

test('the host changes settings on the Run page; every host screen shows them; the next question uses them', async ({
  browser,
  event
}) => {
  const host = new RunHost(await openRunPage(browser, event));
  const otherHost = await openRunPage(browser, event);
  const presenter = await openPresenter(browser, event);
  const page = host.page;

  // Every setting with its value: the defaults, and the test event's grace period of 0.
  await expect(toggle(page, 'Auto-lock questions')).toBeChecked();
  await expect(toggle(page, 'Question timers')).toBeChecked();
  await expect(toggle(page, 'Allow Next before time is up')).not.toBeChecked();
  await expect(settingsArea(page).getByLabel('Grace period', { exact: true })).toHaveValue('0');
  await expect(toggle(page, 'Auto-advance when it ends')).not.toBeChecked();
  await expect(toggle(page, 'Away detection')).not.toBeChecked();
  await expect(settingsArea(page).getByLabel('Away grace period')).toBeDisabled();

  // Changed on one screen, shown on the other.
  await toggle(page, 'Question timers').click();
  await expect(toggle(otherHost, 'Question timers')).not.toBeChecked();
  await settingsArea(page).getByLabel('Grace period', { exact: true }).fill('7');
  await expect(settingsArea(otherHost).getByLabel('Grace period', { exact: true })).toHaveValue('7');
  // The other Run page observes (#93): it shows the settings but can't change them.
  await expect(toggle(otherHost, 'Away detection')).toBeDisabled();
  await toggle(page, 'Away detection').click();
  await expect(toggle(otherHost, 'Away detection')).toBeChecked();
  await expect(settingsArea(page).getByLabel('Away grace period')).toBeEnabled();

  // Timers off: question 1 opens with no time limit, so Next is allowed at once.
  await host.start();
  await host.goTo(1, 'prompt');
  await expect(timer(presenter)).toHaveAccessibleName('No time limit');
  await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled();

  // Timers on again, and Next allowed before time is up: question 2's timer runs and Next shows its answer.
  await toggle(page, 'Question timers').click();
  await toggle(page, 'Allow Next before time is up').click();
  await expect(toggle(otherHost, 'Allow Next before time is up')).toBeChecked();
  await host.goTo(2, 'reading');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(timer(presenter)).toHaveAccessibleName(/seconds left/);
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('heading', { name: 'Answers:' })).toBeVisible();
  await expect(questionHeading(presenter, 2)).toBeVisible();
});

test.describe('with auto-lock off', () => {
  test.use({ eventOptions: { settings: { autoLock: false } } });

  test('moving on leaves the question unlocked; the judge locks it to grade', async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const eagles = await joinAsTeam(browser, event, 1);

    await expect(toggle(host.page, 'Auto-lock questions')).not.toBeChecked();

    await host.start();
    await host.goTo(1, 'prompt');
    await eagles.getByPlaceholder('Type your answer here...').fill('Ten days');
    await expect(host.page.getByText('1 answered', { exact: true })).toBeVisible();
    await host.goTo(2, 'reading');

    const judge = await openGradePage(browser, event);
    await judge.getByRole('button', { name: 'Question 1', exact: true }).click();
    await expect(judge.getByRole('button', { name: 'Mark Answer as Correct' }).first()).toBeDisabled();

    await judge.getByRole('button', { name: 'Lock to Grade' }).click();
    await expect(judge.getByRole('button', { name: 'Lock to Grade' })).toBeHidden();
    await expect(judge.getByRole('button', { name: 'Mark Answer as Correct' }).first()).toBeEnabled();
  });
});
