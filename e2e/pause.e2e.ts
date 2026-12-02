// Pausing in the browser (#25): a pause slide pauses the event with its countdown on every screen; the host replaces
// it with the pause message, edits the message in place and gives it a countdown; Resume goes on to the next item.
// The protocol is covered by src/server/liveRunPause.db.test.ts.
import { expect, joinAsTeam, openPresenter, openRunPage, RunHost, test } from './helpers';

test.use({ eventOptions: { pauseBefore: 2, pauseSeconds: 120 } });

test(
  'a pause slide pauses the event; the host replaces it with the pause message and resumes to the next item',
  { tag: '@team' },
  async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const presenter = await openPresenter(browser, event);
    const team = await joinAsTeam(browser, event, 1);
    const run = host.page;

    // Question 1's answer, then Next: the pause slide (before question 2).
    await host.start();
    await host.goTo(1, 'answer');
    await run.getByRole('button', { name: 'Next' }).click();

    for (const page of [presenter, team]) {
      await expect(page.getByText('Break time')).toBeVisible();
      await expect(page.getByRole('timer')).toHaveAccessibleName(/^1(19|20) seconds left$/);
    }

    await expect(run.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
    await run.getByRole('button', { name: 'Replace with pause message' }).click();

    for (const page of [presenter, team]) {
      await expect(page.getByRole('heading', { name: 'The event is paused.' })).toBeVisible();
      await expect(page.getByRole('timer')).toHaveCount(0);
    }

    // The message, edited in place in the settings: every screen shows the new one.
    await run.getByLabel('Pause message, click to edit').click();
    await run.keyboard.press('ControlOrMeta+A');
    await run.keyboard.type('Back in a moment');
    await run.keyboard.press('Enter');

    for (const page of [presenter, team]) {
      await expect(page.getByRole('heading', { name: 'Back in a moment' })).toBeVisible();
    }

    // Its countdown: started, paused (the screens hold the time left), removed.
    await run.getByLabel('Countdown, minutes and seconds').fill('1:30');
    await run.getByRole('button', { name: 'Start countdown' }).click();
    await expect(presenter.getByRole('timer')).toHaveAccessibleName(/^(89|90) seconds left$/);

    await run.getByRole('button', { name: 'Pause countdown' }).click();
    await expect(run.getByRole('button', { name: 'Resume countdown' })).toBeVisible();
    const held = await presenter.getByRole('timer').getAttribute('aria-label');
    await expect(team.getByRole('timer')).toHaveAccessibleName(held!);

    await run.getByRole('button', { name: 'Remove countdown' }).click();
    await expect(presenter.getByRole('timer')).toHaveCount(0);

    // Resume: the item after the pause slide.
    await run.getByRole('button', { name: 'Resume', exact: true }).click();

    for (const page of [presenter, team]) {
      await expect(page.getByText('Get ready: the questions start again.')).toBeVisible();
    }

    await expect(run.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  }
);
