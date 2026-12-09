// One controlling host (#93): the first Run page controls the run; another one observes, follows the run or browses
// it, and can take control. The protocol: src/server/liveRunHosts.db.test.ts.
import { expect, openRunPage, RunHost, runControl, test } from './helpers';

test('a second Run page observes, browses without changing the run, and takes control', async ({ browser, event }) => {
  const host = new RunHost(await openRunPage(browser, event));
  const controller = host.page;
  const observer = await openRunPage(browser, event);

  await expect(runControl(controller)).toContainText('In control');
  await expect(runControl(observer)).toContainText('Observing');
  await expect(runControl(observer)).toContainText('is in control of the run');

  // The observer changes nothing: no run controls, settings read-only.
  await expect(observer.getByRole('button', { name: 'Start', exact: true })).toHaveCount(0);
  await expect(observer.getByRole('checkbox', { name: 'Auto-lock questions' })).toBeDisabled();

  // The controller starts the run; the observer still has no run controls.
  await host.start();
  await host.next();
  await expect(observer.getByRole('button', { name: 'Pause', exact: true })).toHaveCount(0);

  // Next only browses on an observer, and there's no Show this.
  await observer.getByRole('button', { name: 'Next' }).click();
  await expect(observer.getByRole('status', { name: 'Not live' })).toBeVisible();
  await expect(observer.getByRole('button', { name: 'Show this' })).toHaveCount(0);
  await observer.getByRole('button', { name: 'Back to live' }).click();
  await expect(observer.getByRole('status', { name: 'Not live' })).toHaveCount(0);

  // Take control, after a confirm: the roles swap, and the old controller is told.
  await runControl(observer).getByRole('button', { name: 'Take control' }).click();
  // The old controller's toast lasts 3 s, so it is checked first: on a busy CI machine the checks after it can take
  // that long.
  await observer.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click();
  await expect(controller.getByText('took control of the run. This device now observes.')).toBeVisible();
  await expect(runControl(observer)).toContainText('In control');
  await expect(runControl(controller)).toContainText('Observing');
  await expect(controller.getByRole('button', { name: 'Pause', exact: true })).toHaveCount(0);
  await expect(controller.getByRole('checkbox', { name: 'Auto-lock questions' })).toBeDisabled();

  // The new controller runs the event.
  await observer.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(observer.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
});
