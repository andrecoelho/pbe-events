// Running an event in the browser (#78): the pages are wired to the live run. Host (Run page), presenter, teams
// and judge are separate browser contexts. The protocol itself is covered by src/server/liveRun*.db.test.ts.
import {
  expect,
  joinAsTeam,
  openPresenter,
  openRunPage,
  questionHeading,
  RunHost,
  SLIDE_TEXT,
  test,
  timer
} from './helpers';

test(
  'a team joins by code; the host runs the slides and questions; the presenter and teams follow',
  { tag: '@team' },
  async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const presenter = await openPresenter(browser, event);
    const eagles = await joinAsTeam(browser, event, 1);
    const aguilas = await joinAsTeam(browser, event, 3);

    // Team 2 types its code on the join page, loosely.
    const lions = await (await browser.newContext({ extraHTTPHeaders: { 'X-Real-IP': '10.78.200.2' } })).newPage();
    await lions.goto('/join');
    await lions.getByLabel('Join code').fill(event.teams[1]!.joinCode.toLowerCase());
    await lions.getByRole('button', { name: 'Join' }).click();
    await expect(lions.getByText('Team: Lions')).toBeVisible();

    // A second device opening team 1's link is refused while team 1 is connected (#110), and the box shows the
    // code as the host gives it, with one dash.
    const other = await (await browser.newContext({ extraHTTPHeaders: { 'X-Real-IP': '10.78.200.3' } })).newPage();
    const code = event.teams[0]!.joinCode;
    await other.goto(`/join/${code}`);
    await expect(other.getByRole('alert')).toHaveText(/Team 1 is connected on another device/);
    await expect(other.getByLabel('Join code')).toHaveValue(`${code.slice(0, 3)}-${code.slice(3)}`);

    // A second presenter screen, signed out, joins with the event's presenter code (#117), typed without its dash:
    // the box adds it.
    const overview = await (await host.page.request.get(`/api/events/${event.id}/overview`)).json();
    const presenterCode: string = overview.presenterCode;
    const projector = await (await browser.newContext({ extraHTTPHeaders: { 'X-Real-IP': '10.78.200.4' } })).newPage();
    await projector.goto('/join');
    await projector.getByLabel('Join code').pressSequentially(presenterCode.toLowerCase());
    await expect(projector.getByLabel('Join code')).toHaveValue(
      `${presenterCode.slice(0, 3)}-${presenterCode.slice(3)}`
    );
    await projector.getByRole('button', { name: 'Join' }).click();
    await expect(projector).toHaveURL(`/event-run/presenter?eventId=${event.id}`);

    // The host sees every team connected.
    for (const n of [1, 2, 3]) {
      await expect(host.page.getByRole('button', { name: `Team ${n} options` })).toHaveAttribute(
        'title',
        `Team ${n}: Online`
      );
    }
    await expect(host.page.getByText('3 active')).toBeVisible();

    await host.start();
    for (const page of [presenter, projector, eagles, aguilas, lions]) {
      await expect(page.getByText(SLIDE_TEXT[0]!)).toBeVisible();
    }

    await host.next();
    for (const page of [presenter, eagles, aguilas]) {
      await expect(page.getByText('Welcome to the Demo Event')).toBeVisible();
    }

    // Question 1, read out: each team in its own language, no answer box yet.
    await host.goTo(1, 'reading');
    for (const page of [presenter, eagles, aguilas]) {
      await expect(questionHeading(page, 1)).toBeVisible();
    }
    await expect(eagles.getByText('for how many days did Daniel ask to be tested?')).toBeVisible();
    await expect(aguilas.getByText('¿por cuántos días pidió Daniel ser probado?')).toBeVisible();
    await expect(eagles.getByRole('textbox')).toBeHidden();

    // Open for answers: the timer runs on every screen and the teams can type.
    await host.next();
    for (const page of [presenter, eagles, aguilas]) {
      await expect(timer(page)).toHaveAccessibleName(/seconds left/);
    }
    await expect(eagles.getByPlaceholder('Type your answer here...')).toBeEnabled();

    // The answer: the presenter shows the key in both languages.
    await host.next();
    await expect(presenter.getByText('Ten days')).toBeVisible();
    await expect(presenter.getByText('Diez días')).toBeVisible();
    await expect(eagles.getByRole('textbox')).toBeHidden();

    // Pausing shows on every screen.
    await host.page.getByRole('button', { name: 'Pause', exact: true }).click();
    for (const page of [presenter, eagles]) {
      await expect(page.getByRole('heading', { name: 'The event is paused.' })).toBeVisible();
    }
  }
);
