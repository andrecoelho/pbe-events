// Away detection in the browser (#97): a team page whose tab is hidden shows as away on the Run page, and the time
// beyond the grace period is added to its total, on both screens. Counted only while connected (#110).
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

// The team page is on the title slide, which it gets after away detection's settings, and shows no time away yet
// (the badge appears once some has counted).
const expectNothingCounted = async (page: Page) => {
  await expect(page.getByText('PATHFINDER BIBLE EXPERIENCE')).toBeVisible();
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
    await expect(eagles.getByText(/^Time away: [1-9] s$/)).toBeVisible();
    await expect(eagles.getByText(/^You were away/)).toHaveCount(0);
  }
);

test(
  'away counts only while connected: a page away while offline shows as away once it is back online',
  { tag: '@team' },
  async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const eagles = await joinAsTeam(browser, event, 1);
    const notConnected = eagles.getByText(/Your internet is down|Reconnecting/);
    const awayNow = host.page.getByTitle('Away from the app now');

    await host.start();
    await expectNothingCounted(eagles);

    // The network is down and the team goes to its settings: the host doesn't see it away.
    await eagles.context().setOffline(true);
    await expect(notConnected).toBeVisible();
    await setHidden(eagles, true);
    await expect(awayNow).toHaveCount(0);

    // Back online while still away: from then on it counts.
    await eagles.context().setOffline(false);
    await expect(notConnected).toHaveCount(0);
    await expect(awayNow).toHaveText(/^0:0[2-9]$/);
    await setHidden(eagles, false);
    await expect(eagles.getByText(/^Time away: [1-9] s$/)).toBeVisible();
  }
);

test(
  'leaving the page ends an absence; the Run page shows why the team is offline until it is back',
  { tag: '@team' },
  async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const eagles = await joinAsTeam(browser, event, 1);
    const teamUrl = eagles.url();
    const leftPage = host.page.getByLabel(/^Left the page \d+:\d\d ago$/);

    await host.start();
    await expectNothingCounted(eagles);

    await setHidden(eagles, true);
    await expect(host.page.getByTitle('Away from the app now')).toBeVisible();

    // A search typed in the team page's own tab: it left the page, and is offline rather than away.
    await eagles.goto('about:blank');
    await expect(leftPage).toBeVisible();
    await expect(host.page.getByTitle('Away from the app now')).toHaveCount(0);

    // Back: online, no reason.
    await eagles.goto(teamUrl);
    await expect(eagles.getByText('PATHFINDER BIBLE EXPERIENCE')).toBeVisible();
    await expect(leftPage).toHaveCount(0);
    await expect(host.page.getByRole('button', { name: 'Team 1 options' })).toHaveAttribute('title', 'Team 1: Online');
  }
);
