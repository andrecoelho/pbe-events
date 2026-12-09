// The screenshots the landing page and the docs show (#85), taken from a fresh copy of the demo event. Each test is one
// or more shots; wait on what the page shows before shooting, as the browser tests do (e2e/helpers.ts).
import { expect, joinAsTeam, openEventPage, openRunPage, RunHost, test } from '../e2e/helpers';
import { fitHeight, saveShot } from './save';

test.use({ eventOptions: { name: 'Demo Event' } });

// Landing page hero (#81): the showcase event's Run page (30 Daniel questions, a real event's language colours) with
// question 1 open and two of the three teams answered, wide enough (102rem and up) that the event outline is open
// beside the screen and filled to the bottom.
test.describe(() => {
  test.use({ viewport: { width: 1680, height: 1050 }, eventOptions: { name: 'Fall Regional', showcase: true } });

  test('run page', async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event), [
      'PATHFINDER BIBLE EXPERIENCE',
      'Judges’ decisions are final',
      'Let the testing begin'
    ]);
    const eagles = await joinAsTeam(browser, event, 1);
    const aguilas = await joinAsTeam(browser, event, 3);

    await host.start();
    await host.goTo(1, 'prompt');
    await eagles.getByPlaceholder('Type your answer here...').fill('Nebuchadnezzar');
    await aguilas.getByPlaceholder('Type your answer here...').fill('Nabucodonosor');
    await expect(host.page.locator('div').filter({ hasText: /^2 answered$/ })).toBeVisible();
    await expect(host.page.getByRole('button', { name: 'Hide the outline' })).toBeVisible();

    await saveShot(browser, host.page, 'site/images/run-page.webp');
  });
});

// Docs, Question types: the questions page with every type in both languages.
test('questions page', async ({ browser, event }) => {
  const page = await openEventPage(browser, event, 'questions');

  await expect(page.getByText('According to Daniel 1:7, fill in the blanks').first()).toBeVisible();
  await fitHeight(page, 1280);

  await saveShot(browser, page, 'site/docs/images/questions-page.webp');
});
