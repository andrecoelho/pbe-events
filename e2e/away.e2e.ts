// Away detection in the browser (#97): a team page whose tab is hidden shows as away on the Run page, and the time
// beyond the grace period is added to its total, on both screens.
import type { Page } from '@playwright/test';
import { expect, joinAsTeam, openRunPage, RunHost, test } from './helpers';

// Hides or shows the team page's tab, as switching apps or locking an iPad does.
const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((isHidden) => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (isHidden ? 'hidden' : 'visible')
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

// The team page is on the title screen, which it gets after away detection's settings, and shows no time away yet
// (the badge appears once some has counted).
const expectNothingCounted = async (page: Page) => {
  await expect(page.getByRole('heading', { name: 'PATHFINDER BIBLE EXPERIENCE' })).toBeVisible();
  await expect(page.getByText(/^Time away/)).toHaveCount(0);
};

test.use({ eventOptions: { settings: { awayDetection: true, awayGracePeriod: 1 } } });

test(
  'a team that hides its tab shows as away on the Run page, and its total counts',
  { tag: '@team' },
  async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const eagles = await joinAsTeam(browser, event, 1);

    await host.start();
    await expectNothingCounted(eagles);

    // Away: the host sees it at once, counting up.
    await setHidden(eagles, true);
    await expect(host.page.getByTitle('Away from the app now')).toHaveText(/^0:0[2-9]$/);

    // Back: the time beyond the 1 s grace period counts, on both screens.
    await setHidden(eagles, false);
    await expect(host.page.getByTitle('Away from the app now')).toHaveCount(0);
    await expect(host.page.getByTitle(/^Time away from the app detected/)).toHaveText(/^0:0[1-9]$/);
    await expect(eagles.getByRole('status')).toHaveText(/^You were away \d+ s; \d+ s counted \(1 s grace\)\.$/);
    await expect(eagles.getByText(/^Time away: [1-9] s$/)).toBeVisible();
  }
);

test(
  'an absence counts only if the team page was connected when it went away, and then counts whole',
  { tag: '@team' },
  async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const eagles = await joinAsTeam(browser, event, 1);
    const notConnected = eagles.getByText(/Your internet is down|Reconnecting/);
    const waitMs = async (ms: number) => {
      const from = await eagles.evaluate(() => Date.now());
      await expect.poll(() => eagles.evaluate(() => Date.now())).toBeGreaterThan(from + ms);
    };

    await host.start();
    await expectNothingCounted(eagles);

    // The network is down and the team goes to its settings: nothing counts, even once the connection is back
    // while it's still away.
    await eagles.context().setOffline(true);
    await expect(notConnected).toBeVisible();
    await setHidden(eagles, true);
    await eagles.context().setOffline(false);
    await expect(notConnected).toHaveCount(0);
    // The page checks again (as it does when it reconnects or gets an event) while still away.
    await setHidden(eagles, true);
    await waitMs(2500);
    await expect(host.page.getByTitle('Away from the app now')).toHaveCount(0);
    await setHidden(eagles, false);

    // Away while connected, then the network drops: the whole absence counts once the team is back online, and only
    // this one.
    await setHidden(eagles, true);
    await expect(host.page.getByTitle('Away from the app now')).toHaveText(/^0:0[2-9]$/);
    await eagles.context().setOffline(true);
    await expect(notConnected).toBeVisible();
    await waitMs(2500);
    await setHidden(eagles, false);
    await eagles.context().setOffline(false);

    const notice = eagles.getByRole('status');
    await expect(notice).toHaveText(/^You were away \d+ s; [3-9] s counted \(1 s grace\)\.$/);
    const counted = (await notice.textContent())!.match(/; (\d+) s counted/)![1];
    await expect(eagles.getByText(`Time away: ${counted} s`, { exact: true })).toBeVisible();
  }
);

test.describe('an absence survives the team page going away', () => {
  // Waits until `ms` have passed on the page's clock.
  const waitMs = async (page: Page, ms: number) => {
    const from = await page.evaluate(() => Date.now());
    await expect.poll(() => page.evaluate(() => Date.now())).toBeGreaterThan(from + ms);
  };

  const expectCounted = async (eagles: Page) => {
    await expect(eagles.getByRole('status')).toHaveText(/^You were away \d+ s; [1-9]\d* s counted \(1 s grace\)\.$/);
    await expect(eagles.getByText(/^Time away: [1-9]\d* s$/)).toBeVisible();
  };

  test('a search typed in the team page’s own tab, then Back', { tag: '@team' }, async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const eagles = await joinAsTeam(browser, event, 1);
    const teamUrl = eagles.url();

    await host.start();
    await expectNothingCounted(eagles);

    await eagles.goto('about:blank');
    await waitMs(eagles, 2500);
    await eagles.goto(teamUrl);

    await expectCounted(eagles);
    await expect(host.page.getByTitle(/^Time away from the app detected/)).toHaveText(/^0:0[1-9]$/);
  });

  test(
    'the tab closed, and the event opened again in a new one',
    { tag: '@team' },
    async ({ browser, browserName, event }) => {
      const host = new RunHost(await openRunPage(browser, event));
      const eagles = await joinAsTeam(browser, event, 1);
      const teamUrl = eagles.url();

      await host.start();
      await expectNothingCounted(eagles);

      // On an iPad, closing a tab goes through Safari's tab overview, which hides the page first: the absence is saved
      // then. (Playwright's WebKit drops a storage write made only as the page closes; Chromium keeps it, so it checks
      // a tab closed straight away.)
      if (browserName === 'webkit') {
        await setHidden(eagles, true);
        await expect(host.page.getByTitle('Away from the app now')).toBeVisible();
      }

      await eagles.close({ runBeforeUnload: true });
      // The page closed its connection as it went away: the Run page says so, rather than "reconnecting". (Playwright's
      // WebKit keeps a closed page's connection open until the test ends, so only Chromium checks it.)
      if (browserName !== 'webkit') {
        await expect(host.page.getByText('left page', { exact: true })).toBeVisible();
      }
      await waitMs(host.page, 2500);

      // Opened in a tab that's in front, as a person would.
      const reopened = await eagles.context().newPage();
      await reopened.goto(teamUrl);
      await reopened.bringToFront();

      await expectCounted(reopened);
      await expect(host.page.getByTitle(/^Time away from the app detected/)).toHaveText(/^0:0[1-9]$/);
    }
  );
});
