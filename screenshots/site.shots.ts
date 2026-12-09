// The screenshots the landing page and the docs show (#85), taken from a fresh copy of the demo event. Each test is one
// or more shots; wait on what the page shows before shooting, as the browser tests do (e2e/helpers.ts).
import { expect, joinAsTeam, openEventPage, openRunPage, RunHost, test } from '../e2e/helpers';
import { saveShot } from './save';

test.use({ eventOptions: { name: 'Demo Event' } });

// Landing page hero (#81): the host's Run page with question 1 open and two of the three teams answered.
test.describe(() => {
  test.use({ viewport: { width: 1280, height: 1100 } });

  test('run page', async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const eagles = await joinAsTeam(browser, event, 1);
    const aguilas = await joinAsTeam(browser, event, 3);

    await host.start();
    await host.goTo(1, 'prompt');
    await eagles.getByPlaceholder('Type your answer here...').fill('Ten days');
    await aguilas.getByPlaceholder('Type your answer here...').fill('Diez días');
    await expect(host.page.getByText('2 answered', { exact: true })).toBeVisible();

    await saveShot(browser, host.page, 'site/images/run-page.webp');
  });
});

// Docs, Question types: the questions page with every type in both languages.
test('questions page', async ({ browser, event }) => {
  const page = await openEventPage(browser, event, 'questions');

  await expect(page.getByText('Daniel’s three friends were renamed').first()).toBeVisible();

  await saveShot(browser, page, 'site/docs/images/questions-page.webp');
});
