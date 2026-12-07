// The end of the event in the browser (#115): the host edits the completion message in place and every screen shows
// it on Complete, or (turned off) keeps the item on screen; the pause countdown's field keeps its value after a
// reload. The protocol is covered by src/server/liveRun.db.test.ts.
import { expect, joinAsTeam, openPresenter, openRunPage, questionHeading, RunHost, test } from './helpers';
import type { Page } from '@playwright/test';

const settingsArea = (page: Page) => page.getByRole('region', { name: 'Run settings' });

test('Complete shows the edited completion message on every screen', { tag: '@team' }, async ({ browser, event }) => {
  const host = new RunHost(await openRunPage(browser, event));
  const presenter = await openPresenter(browser, event);
  const team = await joinAsTeam(browser, event, 1);
  const run = host.page;

  await run.getByLabel('Completion message, click to edit').click();
  await run.keyboard.press('ControlOrMeta+A');
  await run.keyboard.type('See you next year!');
  await run.keyboard.press('Enter');
  await expect(settingsArea(run).getByText('See you next year!')).toBeVisible();

  await host.start();
  await host.goTo(1, 'prompt');
  await run.getByRole('button', { name: 'Complete' }).click();

  for (const page of [presenter, team]) {
    await expect(page.getByRole('heading', { name: 'See you next year!' })).toBeVisible();
  }

  await expect(settingsArea(run).getByText('On screen')).toBeVisible();
});

test('turned off, Complete keeps the slide on screen; turned on, the message replaces it', async ({
  browser,
  event
}) => {
  const host = new RunHost(await openRunPage(browser, event));
  const presenter = await openPresenter(browser, event);
  const run = host.page;

  const show = settingsArea(run).getByRole('checkbox', {
    name: 'Show the completion message when the event is completed'
  });

  // Changed once the server has saved it.
  await show.click();
  await expect(show).not.toBeChecked();
  await host.start();
  await host.goTo(1, 'reading');
  await expect(questionHeading(presenter, 1)).toBeVisible();
  await run.getByRole('button', { name: 'Complete' }).click();

  await expect(run.getByRole('button', { name: 'Complete' })).toHaveCount(0);
  await expect(questionHeading(presenter, 1)).toBeVisible();
  await expect(presenter.getByRole('heading', { name: /The event is completed/ })).toHaveCount(0);

  // Turned on afterwards: the message replaces it.
  await show.click();
  await expect(presenter.getByRole('heading', { name: /The event is completed/ })).toBeVisible();
});

test('the pause countdown keeps its value after a reload', async ({ browser, event }) => {
  const run = await openRunPage(browser, event);
  const countdown = run.getByLabel('Countdown, minutes and seconds');

  await expect(countdown).toHaveValue('5:00');
  // Plain seconds: saved, it comes back from the server as m:ss.
  await countdown.fill('90');
  await countdown.blur();
  await expect(countdown).toHaveValue('1:30');
  await run.reload();
  await expect(run.getByLabel('Countdown, minutes and seconds')).toHaveValue('1:30');
});
