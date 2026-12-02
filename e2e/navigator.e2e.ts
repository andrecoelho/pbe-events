// The Run page's event outline (#24): the host browses any question or step without changing what the presenter
// and teams see, then shows it (Show this) or returns (Back to live). The protocol: src/server/liveRun.db.test.ts.
import { expect, joinAsTeam, openPresenter, openRunPage, questionHeading, RunHost, test, timer } from './helpers';

test(
  'the host browses detached, shows a jumped-to step, jumping back never unlocks, and the outline locks any question',
  { tag: '@team' },
  async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const page = host.page;
    const presenter = await openPresenter(browser, event);
    const eagles = await joinAsTeam(browser, event, 1);
    const outline = page.getByRole('navigation', { name: 'Event outline' });
    const notLive = page.getByRole('status', { name: 'Not live' });
    const viewed = page.getByRole('region', { name: 'Not live' });
    // A question's row ("Question 1 P Live …"), not the Go to question picker's "Question 1", which can still count
    // as visible while it fades out.
    const row = (n: number) => outline.getByRole('button', { name: new RegExp(`^Question ${n}\\s`) });
    // A question's step buttons, shown while the pointer is on its row; the viewed step is pressed.
    const step = (n: number, name: 'Reading' | 'Open' | 'Answer') =>
      outline.getByRole('button', { name: `Question ${n}: ${name}`, includeHidden: true });
    // A question's Lock / Unlock button: Unlock is always shown (it marks the question locked), Lock while the pointer
    // is on the row.
    const lockButton = (n: number, name: 'Lock' | 'Unlock') =>
      outline.getByRole('button', { name: `${name} question ${n}`, exact: true, includeHidden: true });
    const pick = async (n: number, name: 'Reading' | 'Open' | 'Answer') => {
      await row(n).hover();
      await step(n, name).click();
    };

    // A 1280 px window starts with the outline closed.
    await outline.getByRole('button', { name: 'Show the outline' }).click();

    // Browsing works before the start, but nothing can go live yet.
    await row(2).click();
    await expect(questionHeading(viewed, 2)).toBeVisible();
    await expect(notLive).toContainText('Browsing: teams are seeing nothing yet.');
    await expect(page.getByRole('button', { name: 'Show this' })).toBeDisabled();
    await page.getByRole('button', { name: 'Back to live' }).click();
    await expect(notLive).toBeHidden();

    // Question 1 open for answers, live.
    await host.start();
    await host.goTo(1, 'prompt');
    await expect(timer(presenter)).toHaveAccessibleName(/seconds left/);

    // Browsing stops at reading steps only, unless more are turned on: turn on Open and Answer.
    for (const name of ['Open', 'Answer']) {
      await outline.getByRole('button', { name, exact: true }).click();
      await expect(outline.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
    }

    // Go to question 3 (the picker), then Next: only this page moves.
    await outline.getByRole('button', { name: 'Go to question' }).click();
    await outline.getByRole('button', { name: 'Question 3', exact: true }).click();
    await expect(questionHeading(viewed, 3)).toBeVisible();
    await expect(notLive).toContainText('Browsing: teams are seeing Question 1, open for answers.');
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(step(3, 'Open')).toHaveAttribute('aria-pressed', 'true');
    await expect(viewed.getByRole('timer')).toHaveAccessibleName(/^\d+ seconds$/);
    await expect(questionHeading(presenter, 1)).toBeVisible();
    await expect(questionHeading(eagles, 1)).toBeVisible();

    // Stepping onto the live item while browsing stays detached: Next there doesn't move the event.
    await row(1).click();
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(notLive).toContainText('Browsing: teams are seeing Question 1, open for answers, shown here.');
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(step(1, 'Answer')).toHaveAttribute('aria-pressed', 'true');
    await expect(questionHeading(presenter, 1)).toBeVisible();
    await expect(timer(presenter)).toHaveAccessibleName(/seconds left/);

    // Back to live changes nothing.
    await page.getByRole('button', { name: 'Back to live' }).click();
    await expect(notLive).toBeHidden();
    await expect(questionHeading(page.getByRole('region', { name: 'On screen' }), 1)).toBeVisible();

    // Question 2's answer, shown on purpose: everyone follows, and question 1, left open, locks.
    await pick(2, 'Answer');
    await expect(step(2, 'Answer')).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Show this' }).click();
    await expect(notLive).toBeHidden();
    await expect(questionHeading(presenter, 2)).toBeVisible();
    await expect(questionHeading(eagles, 2)).toBeVisible();
    await expect(row(2)).toContainText('Live');
    await expect(lockButton(1, 'Unlock')).toBeVisible();

    // Back to question 1 open for answers: still locked, no timer, and the team can't answer.
    await pick(1, 'Open');
    await page.getByRole('button', { name: 'Show this' }).click();
    await expect(timer(presenter)).toHaveAccessibleName('Locked');
    await expect(eagles.getByPlaceholder('Type your answer here...')).toBeDisabled();

    // Unlock it from the outline: the team can answer again.
    await lockButton(1, 'Unlock').click();
    await expect(lockButton(1, 'Lock')).toBeAttached();
    await expect(eagles.getByPlaceholder('Type your answer here...')).toBeEnabled();

    // Lock question 3, which isn't live, then unlock it: question 1 stays live and open.
    await row(3).hover();
    await lockButton(3, 'Lock').click();
    await expect(lockButton(3, 'Unlock')).toBeVisible();
    await expect(questionHeading(presenter, 1)).toBeVisible();
    await expect(eagles.getByPlaceholder('Type your answer here...')).toBeEnabled();
    await lockButton(3, 'Unlock').click();
    await expect(lockButton(3, 'Lock')).toBeAttached();
    await expect(questionHeading(presenter, 1)).toBeVisible();
  }
);
