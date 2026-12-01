// Teams answering in the browser (#78): each question type, the host's answer count, the timer closing a
// question, and an answer typed while offline sent on reconnect.
import { expect, joinAsTeam, openPresenter, openRunPage, RunHost, test, timer } from './helpers';

test(
  'teams answer True/False, Fill in the blank and Points; the host sees the answer count',
  { tag: '@team' },
  async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const eagles = await joinAsTeam(browser, event, 1);
    const lions = await joinAsTeam(browser, event, 2);
    const aguilas = await joinAsTeam(browser, event, 3);
    const answered = (n: number) => host.page.getByText(`${n} answered`, { exact: true });

    await host.start();

    // Points: typed.
    await host.goTo(1, 'prompt');
    await expect(answered(0)).toBeVisible();
    await eagles.getByPlaceholder('Type your answer here...').fill('Ten days');
    await lions.getByPlaceholder('Type your answer here...').fill('Seven days');
    await expect(answered(2)).toBeVisible();

    // True/False: buttons.
    await host.goTo(3, 'prompt');
    await expect(answered(0)).toBeVisible();
    await eagles.getByRole('button', { name: 'True' }).click();
    await lions.getByRole('button', { name: 'False' }).click();
    await aguilas.getByRole('button', { name: 'True' }).click();
    await expect(answered(3)).toBeVisible();

    // Fill in the blank: one box per blank, in the team's language.
    await host.goTo(4, 'prompt');
    await expect(aguilas.getByText('A los tres amigos de Daniel les pusieron por nombre')).toBeVisible();
    for (const [page, names] of [
      [eagles, ['Shadrach', 'Meshach', 'Abednego']],
      [aguilas, ['Sadrac', 'Mesac', 'Abed-nego']]
    ] as const) {
      for (const [i, name] of names.entries()) {
        await page.getByRole('textbox').nth(i).fill(name);
      }
    }
    await expect(answered(2)).toBeVisible();

    // The answer is saved: a reload shows it again.
    await eagles.reload();
    await expect(eagles.getByRole('textbox').nth(1)).toHaveValue('Meshach');
  }
);

test.describe('with a short timer', () => {
  test.use({ eventOptions: { seconds: 3, gracePeriod: 0 } });

  test(
    'the timer runs out and the question locks; a late answer is refused on the team page',
    { tag: '@team' },
    async ({ browser, event }) => {
      const host = new RunHost(await openRunPage(browser, event));
      const presenter = await openPresenter(browser, event);
      const eagles = await joinAsTeam(browser, event, 1);
      const answer = eagles.getByPlaceholder('Type your answer here...');

      await host.start();
      await host.goTo(1, 'prompt');

      // Typed in the last second: the answer is sent after the time is up (the box waits a second for more typing).
      await expect(timer(eagles)).toHaveAccessibleName('1 second left');
      await answer.fill('Ten days');
      await expect(eagles.getByText('Time is up: your answer wasn’t saved.')).toBeVisible();
      await expect(answer).toBeDisabled();

      // The host may move on now, and nobody answered.
      await expect(host.page.getByRole('button', { name: 'Next' })).toBeEnabled();
      await expect(host.page.getByText('0 answered', { exact: true })).toBeVisible();

      // Locking shows on every screen.
      await host.page.getByRole('button', { name: 'Lock Question' }).click();
      for (const page of [eagles, presenter, host.page]) {
        await expect(timer(page)).toHaveAccessibleName('Locked');
      }
    }
  );
});

test(
  'a team goes offline mid-question and its answer is sent on reconnect',
  { tag: '@team' },
  async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const eagles = await joinAsTeam(browser, event, 1);

    await host.start();
    await host.goTo(1, 'prompt');

    await eagles.context().setOffline(true);
    await expect(eagles.getByText('Your internet is down.')).toBeVisible();
    await eagles.getByPlaceholder('Type your answer here...').fill('Ten days');
    await expect(host.page.getByText('0 answered', { exact: true })).toBeVisible();

    await eagles.context().setOffline(false);
    await expect(host.page.getByText('1 answered', { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(eagles.getByText('Your internet is down.')).toBeHidden();
  }
);
