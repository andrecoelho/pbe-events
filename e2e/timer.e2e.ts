// The question timer (#21): pausing, restarting at a custom value and ending it from the Run page's timer buttons, then the grace
// period (0 on plain red, no count-up, on the presenter and the team page) and the time-up icon.
import { expect, joinAsTeam, openPresenter, openRunPage, RunHost, test, timer } from './helpers';

test.use({ eventOptions: { seconds: 30, gracePeriod: 3 } });

test(
  'restart the timer at a custom value; grace period, then time is up',
  { tag: '@team' },
  async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const presenter = await openPresenter(browser, event);
    const eagles = await joinAsTeam(browser, event, 1);
    const screens = [presenter, eagles];

    await host.start();
    await host.goTo(1, 'prompt');
    for (const page of screens) {
      await expect(timer(page)).toHaveAccessibleName(/^(30|29) seconds left$/);
    }

    // Pause the timer only: the button turns into Resume, the run stays in progress; then resume it.
    await host.page.getByRole('button', { name: 'Pause Timer' }).click();
    await expect(host.page.getByRole('button', { name: 'Resume Timer' })).toBeVisible();
    await expect(host.page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await host.page.getByRole('button', { name: 'Resume Timer' }).click();
    await expect(host.page.getByRole('button', { name: 'Pause Timer' })).toBeVisible();

    // The chevron opens the menu, set to the question's full time; start it at 1 second instead.
    await host.page.getByRole('button', { name: 'Custom time' }).click();
    const seconds = host.page.getByRole('spinbutton', { name: 'Seconds' });
    await expect(seconds).toHaveValue('30');
    await seconds.fill('1');
    await host.page.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(host.page.getByRole('form', { name: 'Custom time' })).toBeHidden();

    // Past the second: 0 on plain red through the grace period (the Run page alone counts it up), then the time-up
    // icon on plain red.
    await expect(timer(host.page)).toHaveAccessibleName(/^Grace period: [0-2] of 3 seconds$/);
    for (const page of screens) {
      await expect(timer(page)).toHaveAccessibleName('0 seconds left');
      await expect(timer(page)).toHaveText('0');
      await expect(timer(page)).toHaveClass(/from-orange-500 via-red-500/);
      await expect(timer(page).getByTestId('grace-stripes')).toHaveCount(0);
    }
    for (const page of screens) {
      await expect(timer(page)).toHaveAccessibleName('Time is up');
      await expect(timer(page).getByTestId('grace-stripes')).toHaveCount(0);
      await expect(timer(page).locator('svg')).toBeVisible();
    }
    await expect(eagles.getByPlaceholder('Type your answer here...')).toBeDisabled();
    await expect(host.page.getByRole('button', { name: 'Pause Timer' })).toBeHidden();

    // The main part restarts the full time, and the team can answer again.
    await host.page.getByRole('button', { name: 'Restart Timer' }).click();
    for (const page of screens) {
      await expect(timer(page)).toHaveAccessibleName(/^(30|29) seconds left$/);
    }
    await expect(eagles.getByPlaceholder('Type your answer here...')).toBeEnabled();

    // End Timer: time is up at once, grace period skipped.
    await host.page.getByRole('button', { name: 'End Timer' }).click();
    for (const page of screens) {
      await expect(timer(page)).toHaveAccessibleName('Time is up');
    }
    await expect(eagles.getByPlaceholder('Type your answer here...')).toBeDisabled();
    await expect(host.page.getByRole('button', { name: 'End Timer' })).toBeHidden();
  }
);
