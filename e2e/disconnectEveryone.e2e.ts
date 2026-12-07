// Disconnect everyone (#100), from the event's Connections tab: the run is paused first, every screen shows
// "Disconnected by an organizer" and waits, and Reconnect brings each one back (the team without its join code).
// The protocol itself (pause first, absences, close code) is in liveRun.db.test.ts.
import {
  expect,
  joinAsTeam,
  openEventPage,
  openGradePage,
  openPresenter,
  openRunPage,
  RunHost,
  runControl,
  test
} from './helpers';

const DISCONNECTED = 'Disconnected by an organizer';

test(
  'disconnect everyone pauses the run; every screen waits for Reconnect',
  { tag: '@team' },
  async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const presenter = await openPresenter(browser, event);
    const grade = await openGradePage(browser, event);
    const results = await openEventPage(browser, event, 'results');
    const eagles = await joinAsTeam(browser, event, 1);

    await host.start();
    await host.goTo(1, 'prompt');

    const connections = await openEventPage(browser, event, 'connections');

    await expect(connections.getByText('In progress', { exact: true })).toBeVisible();
    await expect(connections.getByRole('heading', { name: 'Roles' })).toHaveCount(0);
    await connections.getByRole('button', { name: 'Disconnect everyone' }).click();
    await expect(connections.getByText('The run is paused first')).toBeVisible();
    await connections.getByRole('button', { name: 'Confirm' }).click();
    await expect(connections.getByText('Not open', { exact: true })).toBeVisible();

    for (const page of [host.page, presenter, grade, results, eagles]) {
      await expect(page.getByRole('heading', { name: DISCONNECTED })).toBeVisible();
    }

    // Nothing comes back on its own.
    await connections.reload();
    await expect(connections.getByText('Not open', { exact: true })).toBeVisible();

    // Reconnect reloads the page: the run is still paused, and the team is back without its code.
    await host.page.getByRole('button', { name: 'Reconnect' }).click();
    await expect(runControl(host.page)).toHaveText(/In control|Observing/);
    await expect(host.page.getByRole('button', { name: 'Resume' })).toBeVisible();

    await eagles.getByRole('button', { name: 'Reconnect' }).click();
    await expect(eagles.getByText(`Team: ${event.teams[0]!.name}`)).toBeVisible();
    await expect(eagles.getByText('The event is paused.')).toBeVisible();

    await expect(connections.getByText('Paused', { exact: true })).toBeVisible();
  }
);
