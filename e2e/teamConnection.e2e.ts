// Team connections in the browser (#110): a device holds its team only while connected, the host disconnects a
// device, the team page joins again with one click, and the save indicator says whether the server has the answer.
import { expect, joinAsTeam, openRunPage, RunHost, test } from './helpers';

const teamTitle = (host: RunHost, n: number) => host.page.getByRole('button', { name: `Team ${n} options` });

test(
  'the host disconnects a team: its page says so and joins again with one click',
  { tag: '@team' },
  async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const eagles = await joinAsTeam(browser, event, 1);

    await expect(teamTitle(host, 1)).toHaveAttribute('title', 'Team 1: Online');
    await teamTitle(host, 1).click();
    await host.page.getByRole('button', { name: 'Disconnect' }).click();

    await expect(eagles.getByRole('heading', { name: 'Disconnected by an organizer' })).toBeVisible();
    await expect(teamTitle(host, 1)).toHaveAttribute('title', /^Team 1: Disconnected by an organizer \d+:\d\d ago$/);
    await expect(host.page.getByLabel(/^Disconnected by an organizer/)).toBeVisible();

    // The remembered code: one click, no typing.
    await eagles.getByRole('button', { name: 'Join again' }).click();
    await expect(eagles.getByText('Team: Eagles')).toBeVisible();
    await expect(teamTitle(host, 1)).toHaveAttribute('title', 'Team 1: Online');
  }
);

test(
  'another device takes a team whose page left; the first device says so and is refused while the other is online',
  { tag: '@team' },
  async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const eagles = await joinAsTeam(browser, event, 1);
    const teamUrl = eagles.url();

    await eagles.goto('about:blank');
    await expect(teamTitle(host, 1)).toHaveAttribute('title', /^Team 1: Left the page/);

    await joinAsTeam(browser, event, 1);
    await expect(teamTitle(host, 1)).toHaveAttribute('title', 'Team 1: Online');

    await eagles.goto(teamUrl);
    await expect(eagles.getByRole('heading', { name: 'Your team was opened on another device' })).toBeVisible();
    await eagles.getByRole('button', { name: 'Join again' }).click();
    await expect(eagles.getByRole('alert')).toHaveText(/Team 1 is connected on another device/);
  }
);

test(
  'the save indicator: Saved once the server has the answer; Not saved when the question closes without it',
  { tag: '@team' },
  async ({ browser, event, browserName }) => {
    // Playwright's offline mode closes open WebSockets only in Chromium; in WebKit and Firefox the answer still saves.
    test.skip(browserName !== 'chromium', 'offline mode keeps the WebSocket open');

    const host = new RunHost(await openRunPage(browser, event));
    const eagles = await joinAsTeam(browser, event, 1);
    const answer = eagles.getByPlaceholder('Type your answer here...');
    const saveStatus = eagles.getByRole('status');

    await host.start();
    await host.goTo(1, 'prompt');

    await answer.fill('Ten days');
    await expect(saveStatus).toHaveText('Saved');

    // Offline: after 2 s the change shows as saving; the question closes before it's back, so nothing new is saved.
    await eagles.context().setOffline(true);
    await expect(eagles.getByText('Your internet is down.')).toBeVisible();
    await answer.fill('Seven days');
    await expect(saveStatus).toHaveText('Saving…');

    await host.next();
    await eagles.context().setOffline(false);
    await expect(saveStatus).toHaveText('Last change not saved', { timeout: 20_000 });
  }
);
