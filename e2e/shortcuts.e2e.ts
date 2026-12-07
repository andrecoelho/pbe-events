// Keyboard shortcuts on the Run and Grade pages (#17): each key presses the page's own button, and `?` opens the
// legend.
import { expect, joinAsTeam, openGradePage, openRunPage, questionHeading, RunHost, SLIDE_TEXT, test } from './helpers';

test('the host moves, locks, pauses the timer and browses with keys', async ({ browser, event }) => {
  const host = new RunHost(await openRunPage(browser, event));
  const page = host.page;
  const onScreen = page.getByRole('region', { name: 'On screen' });
  const legend = page.getByRole('dialog', { name: 'Keyboard shortcuts' });

  await page.keyboard.press('?');
  await expect(legend).toBeVisible();
  await expect(legend.getByText('Lock or unlock the question')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(legend).toBeHidden();

  // Start has no key: the event starts only with a click.
  await host.start();
  await page.keyboard.press(' ');
  await expect(onScreen.getByText(SLIDE_TEXT[1]!)).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(onScreen.getByText(SLIDE_TEXT[0]!)).toBeVisible();

  // One step at a time: Next waits for the server before it moves again, as the button does.
  await page.keyboard.press('ArrowRight');
  await expect(onScreen.getByText(SLIDE_TEXT[1]!)).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(onScreen.getByText(SLIDE_TEXT[2]!)).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(questionHeading(onScreen, 1)).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Restart Timer' })).toBeVisible();

  await page.keyboard.press('t');
  await expect(page.getByRole('button', { name: 'Resume Timer' })).toBeVisible();
  await page.keyboard.press('t');
  await expect(page.getByRole('button', { name: 'Pause Timer' })).toBeVisible();

  await page.keyboard.press('l');
  await expect(page.getByRole('button', { name: 'Unlock Question', exact: true })).toBeVisible();
  await page.keyboard.press('l');
  await expect(page.getByRole('button', { name: 'Lock Question', exact: true })).toBeVisible();

  // Browsing: O opens the outline, Esc goes back to live.
  const outline = page.getByRole('navigation', { name: 'Event outline' });
  const notLive = page.getByRole('status', { name: 'Not live' });

  await page.keyboard.press('o');
  await outline.getByRole('button', { name: /^Question 3\s/ }).click();
  await expect(notLive).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(notLive).toBeHidden();
  await expect(page.getByRole('button', { name: 'Lock Question', exact: true })).toBeVisible();
});

test('a judge grades with keys', async ({ browser, event }) => {
  const host = new RunHost(await openRunPage(browser, event));
  const eagles = await joinAsTeam(browser, event, 1);
  const lions = await joinAsTeam(browser, event, 2);

  await host.start();
  await host.goTo(3, 'prompt');
  await eagles.getByRole('button', { name: 'True' }).click();
  await lions.getByRole('button', { name: 'True' }).click();
  await expect(host.page.getByText('2 answered', { exact: true })).toBeVisible();
  // Moving on locks question 3, so it can be graded.
  await host.goTo(4, 'reading');

  const judge = await openGradePage(browser, event);
  const points = (team: number) => judge.getByTestId(`points-${team}`).getByRole('spinbutton');

  await judge.getByRole('button', { name: 'Question 3', exact: true }).click();
  await expect(judge.getByText('Question #3')).toBeVisible();

  // Down goes to the first team's points; X marks it incorrect and keeps the focus there.
  await judge.keyboard.press('ArrowDown');
  await expect(points(1)).toBeFocused();
  await judge.keyboard.press('x');
  await expect(points(1)).toHaveValue('0');
  await expect(points(1)).toBeFocused();

  // A confirms the next team's automatic grade; Up and C change the first team's mind.
  await judge.keyboard.press('ArrowDown');
  await expect(points(2)).toBeFocused();
  await judge.keyboard.press('a');
  await expect(judge.getByRole('button', { name: 'Confirm Automatic Grade' })).toHaveCount(0);
  await judge.keyboard.press('ArrowUp');
  await judge.keyboard.press('c');
  await expect(points(1)).not.toHaveValue('0');

  // ] and [ move between questions, also from a points box.
  await judge.keyboard.press(']');
  await expect(judge.getByText('Question #4')).toBeVisible();
  await judge.keyboard.press('[');
  await expect(judge.getByText('Question #3')).toBeVisible();
});
