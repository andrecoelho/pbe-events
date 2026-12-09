// Grading and the question freeze in the browser (#78): automatic grades on the Grade page, a judge's points,
// who graded what (#106), the Results totals and tiers (#114), what the Questions page allows once teams answer (#95), and judges'
// assignments (#28).
import {
  expect,
  joinAsTeam,
  openEventPage,
  openGradePage,
  openPresenter,
  openRunPage,
  questionHeading,
  RunHost,
  signedInPage,
  test
} from './helpers';
import type { Locator, Page, WebSocketRoute } from '@playwright/test';

test('auto-grades show on the Grade page; a judge grades; Results show the right totals @grade', async ({
  browser,
  event
}) => {
  // The longest test (host, two teams, judge, Results and Questions pages): over 30 s when the whole suite runs on
  // a busy machine.
  test.slow();

  const host = new RunHost(await openRunPage(browser, event));
  const eagles = await joinAsTeam(browser, event, 1);
  const lions = await joinAsTeam(browser, event, 2);
  const answered = (n: number) => host.page.getByText(`${n} answered`, { exact: true });

  await host.start();
  await host.goTo(3, 'prompt');
  await eagles.getByRole('button', { name: 'True' }).click();
  await lions.getByRole('button', { name: 'True' }).click();
  await expect(answered(2)).toBeVisible();

  await host.goTo(4, 'prompt');
  for (const [page, names] of [
    [eagles, ['Shadrach', 'Meshach', 'Abednego']],
    [lions, ['Shadrach', 'Misael', 'Abednego']]
  ] as const) {
    for (const [i, name] of names.entries()) await page.getByRole('textbox').nth(i).fill(name);
  }
  await expect(answered(2)).toBeVisible();

  // Moving on to question 5 locks question 4, so it can be graded.
  await host.goTo(5, 'reading');

  const judge = await openGradePage(browser, event);
  const row = (team: number) =>
    judge.getByRole('row').filter({ has: judge.getByRole('cell', { name: String(team), exact: true }) });
  const myGrading = judge.getByRole('region', { name: 'My grading' });
  const gradedBy = judge.getByLabel('Graded by', { exact: true });

  // My grading (#106): questions 3 and 4 have answers, and none is graded yet.
  await expect(myGrading.getByRole('status')).toHaveText('My grading: 0 of 2 questions done');
  await expect(myGrading.getByRole('button', { name: 'Go to questions 3–4' })).toBeVisible();

  await judge.getByRole('button', { name: 'Question 4', exact: true }).click();
  await expect(judge.getByText('Question #4')).toBeVisible();

  // Each language has its own colour, the same in the question and the answers (#8).
  const background = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).backgroundColor);
  const question = judge.getByRole('table', { name: 'Question' });
  const en = await background(question.getByText('EN', { exact: true }));
  expect(await background(question.getByText('ES', { exact: true }))).not.toBe(en);
  expect(await background(row(1).getByText('EN', { exact: true }))).toBe(en);

  await expect(row(1).getByText('auto 3')).toBeVisible();
  await expect(row(2).getByText('auto 2')).toBeVisible();
  await expect(gradedBy).toHaveText('Not graded yet');
  await expect(judge.getByTestId('points-1')).toHaveAttribute('data-float-tip', /^Graded automatically; not confirmed/);

  // The judge accepts Lions' second name: their points win over the automatic 2, and the judge is its grader.
  await row(2).getByRole('button', { name: 'Mark Answer as Correct' }).click();
  await expect(row(2).getByRole('spinbutton')).toHaveValue('3');
  await expect(judge.getByTestId('points-2')).toHaveAttribute('data-float-tip', /^Graded by Test Judge at /);
  await expect(gradedBy).toHaveText('Test (1 team) · 1 team left');

  // Confirming Eagles' automatic grade grades the last answer, so the question is graded.
  await judge.getByRole('button', { name: 'Confirm 1 automatic grade' }).click();
  await expect(gradedBy).toHaveText(/^Graded by Test, /);
  await expect(judge.getByRole('button', { name: 'Confirm 1 automatic grade' })).toHaveCount(0);
  await expect(judge.getByTestId('points-1')).toHaveAttribute('data-float-tip', /^Graded by Test Judge at /);
  await expect(myGrading.getByRole('status')).toHaveText('My grading: 1 of 2 questions done');
  await expect(myGrading.getByRole('button', { name: 'Go to questions 3–4' })).toHaveCount(0);
  await expect(myGrading.getByRole('button', { name: 'Go to question 3' })).toBeVisible();

  // Results: Eagles 1 + 3, Lions 1 + 3 (the judge's points), out of 10; not final while question 3 is ungraded.
  // The table and the chart (#94) both follow live; each bar is a button that uses its points as 100%.
  const results = await openEventPage(browser, event, 'results');
  const points = (name: string) => results.getByRole('row').filter({ hasText: name }).getByRole('cell').nth(4);
  const bar = (name: string) => results.getByRole('button', { name: new RegExp(`^${name}: `) });

  await expect(points('Eagles')).toHaveText('4');
  await expect(points('Lions')).toHaveText('4');
  await expect(points('Águilas')).toHaveText('0');
  await expect(bar('Lions')).toHaveAccessibleName('Lions: 4 of 10 points. Use as 100%');
  await expect(bar('Águilas')).toHaveAccessibleName('Águilas: 0 of 10 points. Use as 100%');
  await expect(results.getByText('Not final: 1 question still being graded')).toBeVisible();

  // Question 3, True/False: graded automatically; confirming both grades finishes the judge's part.
  await myGrading.getByRole('button', { name: 'Go to question 3' }).click();
  await expect(row(1).getByText('auto 1')).toBeVisible();
  await expect(row(2).getByText('auto 1')).toBeVisible();
  await judge.getByRole('button', { name: 'Confirm 2 automatic grades' }).click();
  await expect(myGrading.getByText('All your questions are graded')).toBeVisible();
  await expect(results.getByText(/^Not final/)).toHaveCount(0);

  // The Questions page shows who graded each answered question.
  const questions = await openEventPage(browser, event, 'questions');
  await expect(questions.getByLabel(/^Graded by Test Judge, last at /)).toHaveCount(2);
  await questions.close();

  // A judge clearing the points brings the automatic grade back, ungraded again, and Results follow live.
  await judge.getByRole('button', { name: 'Question 4' }).click();
  await row(2).getByRole('button', { name: 'Clear Points' }).click();
  await expect(row(2).getByText('auto 2')).toBeVisible();
  await expect(points('Lions')).toHaveText('3');
  await expect(bar('Lions')).toHaveAccessibleName('Lions: 3 of 10 points. Use as 100%');
  await expect(myGrading.getByRole('status')).toHaveText('My grading: 1 of 2 questions done');
  await expect(results.getByText('Not final: 1 question still being graded')).toBeVisible();

  // Results misses what changes while its connection is down, so it reloads when it connects again. The page's
  // socket is routed through the test, which drops what the server sends and then closes it.
  let dropping = false;
  let socket: WebSocketRoute | undefined;

  await results.routeWebSocket(/\/event-run\/ws/, (route) => {
    const server = route.connectToServer();

    server.onMessage((message) => !dropping && route.send(message));
    route.onMessage((message) => server.send(message));
    socket = route;
  });
  await results.reload();
  await expect(points('Lions')).toHaveText('3');
  await expect(results.getByText('Live', { exact: true })).toBeVisible();

  dropping = true;
  await row(2).getByRole('button', { name: 'Mark Answer as Correct' }).click();
  await expect(row(2).getByRole('spinbutton')).toHaveValue('3');
  dropping = false;
  await socket!.close();
  await expect(points('Lions')).toHaveText('4');
  await expect(bar('Lions')).toHaveAccessibleName('Lions: 4 of 10 points. Use as 100%');

  // The tiers (#114): dragging the 2nd place handle moves its cutoff, and Eagles' 40% becomes 2nd place.
  const placement = (name: string) => results.getByRole('row').filter({ hasText: name }).getByRole('cell').nth(9);
  const secondCutoff = results.getByRole('slider', { name: '2nd place cutoff' });
  const firstBand = results.getByRole('slider', { name: /^Move the 1st place band/ });
  const savedTiers = () =>
    results.waitForResponse((r) => r.url().endsWith('/results/tiers') && r.request().method() === 'PUT');
  const plot = (await firstBand.locator('..').boundingBox())!;
  const handle = (await secondCutoff.boundingBox())!;

  const reset = results.getByRole('button', { name: 'Reset' });

  await expect(placement('Eagles')).toHaveText('3rd · 40.00%');
  await expect(reset).toBeDisabled();

  let saved = savedTiers();

  await results.mouse.move(handle.x + handle.width - 4, handle.y + handle.height / 2);
  await results.mouse.down();
  await results.mouse.move(plot.x + plot.width * 0.35, handle.y + handle.height / 2, { steps: 5 });
  await results.mouse.up();
  await expect(secondCutoff).toHaveAttribute('aria-valuenow', '35');
  await expect(placement('Eagles')).toHaveText('2nd · 40.00%');
  await expect(results.getByText('2nd place: 35%+')).toBeVisible();
  await saved;

  // A band moves the 100% reference (here by keyboard, a point a key): at 4 points Eagles are 1st.
  saved = savedTiers();
  await firstBand.focus();
  await firstBand.press('ArrowLeft');
  await expect(results.getByRole('spinbutton', { name: /100% is/ })).toHaveValue('9');

  for (let i = 0; i < 5; i++) {
    await firstBand.press('ArrowLeft');
  }

  await expect(results.getByRole('spinbutton', { name: /100% is/ })).toHaveValue('4');
  await expect(placement('Eagles')).toHaveText('1st · 100.00%');
  await saved;

  // Saved with the event: a reload shows the same tiers.
  await results.reload();
  await expect(secondCutoff).toHaveAttribute('aria-valuenow', '35');
  await expect(results.getByRole('spinbutton', { name: /100% is/ })).toHaveValue('4');
  await expect(placement('Lions')).toHaveText('1st · 100.00%');

  // Reset, always there so it never pops up under the pointer: the max points and the default cutoffs again.
  await reset.click();
  await expect(results.getByRole('spinbutton', { name: /100% is/ })).toHaveValue('10');
  await expect(secondCutoff).toHaveAttribute('aria-valuenow', '80');
  await expect(placement('Eagles')).toHaveText('3rd · 40.00%');
  await expect(reset).toBeDisabled();
});

test('an answered question can’t be edited on the Questions page; an unanswered one can, and the presenter shows it', async ({
  browser,
  event
}) => {
  const host = new RunHost(await openRunPage(browser, event));
  const presenter = await openPresenter(browser, event);
  const eagles = await joinAsTeam(browser, event, 1);

  await host.start();
  await host.goTo(1, 'prompt');
  await eagles.getByPlaceholder('Type your answer here...').fill('Ten days');
  await expect(host.page.getByText('1 answered', { exact: true })).toBeVisible();

  // Question 2 is on screen while the organizer edits it.
  await host.goTo(2, 'reading');
  await expect(questionHeading(presenter, 2)).toBeVisible();

  const questions = await openEventPage(browser, event, 'questions');
  const editor = questions.locator('[contenteditable]');

  // Question 1 was answered: marked read-only, and clicking its prompt opens no editor.
  await expect(questions.getByLabel(/^Answered: only the answer key can be corrected/)).toBeVisible();
  await questions.getByRole('cell', { name: /for how many days did Daniel ask to be tested/ }).click();
  await expect(editor).toHaveCount(0);

  // Question 2 wasn't: its prompt can change, and the presenter shows the change straight away.
  await questions.getByRole('cell', { name: /^Name the four young men from Judah/ }).click();
  await expect(editor).toBeVisible();
  await editor.press('ControlOrMeta+a');
  await editor.pressSequentially('Name Daniel’s three friends and Daniel.');
  await editor.press('Enter');
  await expect(questions.getByRole('cell', { name: 'Name Daniel’s three friends and Daniel.' })).toBeVisible();

  await expect(presenter.getByText('Name Daniel’s three friends and Daniel.')).toBeVisible();
  await expect(eagles.getByText('Name Daniel’s three friends and Daniel.')).toBeVisible();
});

test(
  'clearing a question’s answers empties the team’s answer box; clearing its grades reaches the judge (#96)',
  { tag: '@team' },
  async ({ browser, event }) => {
    const host = new RunHost(await openRunPage(browser, event));
    const eagles = await joinAsTeam(browser, event, 1);
    const answerBox = eagles.getByPlaceholder('Type your answer here...');
    const answered = (n: number) => host.page.getByText(`${n} answered`, { exact: true });
    const confirm = (page: Page, text: string | RegExp) =>
      page.getByRole('dialog').filter({ hasText: text }).getByRole('button', { name: 'Confirm' });

    await host.start();
    await host.goTo(1, 'prompt');
    await answerBox.fill('Seven days');
    await expect(answered(1)).toBeVisible();

    // The Run page clears the question on screen: the team's box empties and it can answer afresh.
    await host.page.getByRole('button', { name: 'Clear Answers' }).click();
    await confirm(host.page, '1 team’s answer is deleted').click();
    await expect(answered(0)).toBeVisible();
    await expect(answerBox).toHaveValue('');
    await answerBox.fill('Ten days');
    await expect(answered(1)).toBeVisible();

    // Question 1 locks when the host moves on; the owner grades it on the Grade page, a judge watches.
    await host.goTo(2, 'reading');
    const judge = await openGradePage(browser, event);
    const owner = await signedInPage(browser, event.owner, `/app/events/${event.id}/grade`);
    const gradedBy = (page: Page) => page.getByLabel('Graded by', { exact: true });
    await owner.getByRole('button', { name: 'Mark Answer as Correct' }).click();
    await expect(gradedBy(judge)).toHaveText(/^Graded by Test/);

    // Only owners and admins can clear grades.
    await expect(judge.getByRole('button', { name: 'Clear Grades' })).toHaveCount(0);
    await owner.getByRole('button', { name: 'Clear Grades' }).click();
    await confirm(owner, 'Judges will need to grade question 1 again').click();
    await expect(gradedBy(judge)).toHaveText('Not graded yet');
    await expect(judge.getByRole('spinbutton')).toHaveValue('');

    // The Questions page clears the answers too: question 1 is editable again.
    const questions = await openEventPage(browser, event, 'questions');
    await expect(questions.getByLabel(/^Answered: only the answer key can be corrected/)).toBeVisible();
    await questions.getByRole('button', { name: 'Clear question 1’s answers' }).click();
    await confirm(questions, '1 team’s answer is deleted').click();
    await expect(questions.getByLabel(/^Answered:/)).toHaveCount(0);
    await expect(judge.getByRole('spinbutton')).toHaveCount(0);
  }
);

test('a judge’s assignment narrows their Grade page; owners see each judge’s view (#28) @grade', async ({
  browser,
  event
}) => {
  const host = new RunHost(await openRunPage(browser, event));
  const eagles = await joinAsTeam(browser, event, 1);
  const lions = await joinAsTeam(browser, event, 2);

  await host.start();
  await host.goTo(3, 'prompt');
  await eagles.getByRole('button', { name: 'True' }).click();
  await lions.getByRole('button', { name: 'False' }).click();
  await expect(host.page.getByText('2 answered', { exact: true })).toBeVisible();
  await host.goTo(4, 'reading');

  // The owner gives the judge question 3, for Lions only: typed into the Questions cell, picked in the Teams list.
  const permissions = await openEventPage(browser, event, 'permissions');

  // The plus opens an empty assignment on its Questions cell.
  await permissions.getByRole('button', { name: 'Add an assignment for Test Judge' }).click();
  await expect(permissions.getByLabel('Questions', { exact: true })).toBeFocused();
  await permissions.keyboard.type('3');
  await expect(permissions.getByRole('button', { name: 'Question 3', pressed: true })).toBeVisible();
  await permissions.keyboard.press('Tab');
  await expect(permissions.getByRole('combobox')).toBeFocused();
  await permissions.keyboard.type('li');
  await permissions.keyboard.press('Space');
  await expect(permissions.getByRole('option', { name: '2 · Lions', selected: true })).toBeVisible();
  await permissions.keyboard.press('Escape');

  // With something in it, the assignment stays on show, and the plus is gone.
  const assignment = permissions.getByRole('table', { name: 'Test Judge’s assignment' });

  await expect(assignment.getByRole('cell', { name: '3', exact: true })).toBeVisible();
  await expect(assignment).toContainText('2 · Lions');
  await expect(permissions.getByRole('button', { name: 'Add an assignment for Test Judge' })).toHaveCount(0);
  // The gaps sit beside the table as a question strip; the first one is spelled out (#113).
  const gaps = permissions.getByRole('complementary', { name: 'Coverage gaps' });

  await expect(gaps.getByRole('status')).toHaveText('Question 1: no judge for all teams');
  await gaps.getByRole('button', { name: 'Question 3', exact: true }).click();
  await expect(gaps.getByRole('status')).toHaveText('Question 3: no judge for teams 1, 3');

  // The judge sees only question 3 and team 2, and grading it finishes their part.
  const judge = await openGradePage(browser, event);
  const myGrading = judge.getByRole('region', { name: 'My grading' });

  await expect(judge.getByRole('button', { name: /^Question \d+$/ })).toHaveText(['3']);
  await expect(myGrading.getByRole('status')).toHaveText('My grading: 0 of 1 questions done');
  await expect(judge.getByRole('button', { name: 'Mark Answer as Correct' })).toHaveCount(1);
  await judge.getByRole('button', { name: 'Mark Answer as Correct' }).click();
  await expect(myGrading.getByRole('status')).toHaveText('All your questions are graded');

  // The owner: question 3 is partly graded in All, done in the judge's view.
  const owner = await signedInPage(browser, event.owner, `/app/events/${event.id}/grade`);
  const question3 = owner.getByRole('button', { name: 'Question 3', exact: true });

  await expect(question3).toHaveAttribute('title', 'Partially graded: 1 of 2 teams graded');

  // The grading bar: the judges picker starts it, and a short warning about the gaps ends it; the warning's button
  // opens them as a question strip (#113).
  const gradingBar = owner.getByRole('region', { name: 'Grading' });
  const gapsNote = gradingBar.getByRole('note', { name: 'Coverage gaps' });

  await expect(gapsNote).toContainText('5 questions have teams no judge grades.');
  await gapsNote.getByRole('button', { name: 'Show gaps' }).click();
  await expect(gapsNote.getByRole('status')).toHaveText('Question 1: no judge for all teams');
  await gapsNote.getByRole('button', { name: 'Question 3', exact: true }).click();
  await expect(gapsNote.getByRole('status')).toHaveText('Question 3: no judge for teams 1, 3');
  await gapsNote.getByRole('button', { name: 'Show gaps' }).click();
  await expect(gapsNote.getByRole('status')).toBeHidden();
  await gradingBar.getByRole('button', { name: 'All judges' }).click();
  await expect(owner.getByRole('button', { name: 'Test Judge: all done' })).toBeVisible();
  await owner.getByRole('button', { name: /^Test Judge:/ }).click();
  await expect(owner.getByRole('button', { name: 'Test Judge’s view' })).toBeVisible();
  await expect(question3).toHaveAttribute('title', 'Graded');
  await expect(owner.getByRole('button', { name: /^Question \d+$/ })).toHaveText(['3']);
});
