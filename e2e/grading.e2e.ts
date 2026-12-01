// Grading and the question freeze in the browser (#78): automatic grades on the Grade page, a judge's points,
// the Results totals, and what the Questions page allows once teams answer (#95).
import {
  expect,
  joinAsTeam,
  openEventPage,
  openGradePage,
  openPresenter,
  openRunPage,
  questionHeading,
  RunHost,
  test
} from './helpers';

test('auto-grades show on the Grade page; a judge grades; Results show the right totals', async ({
  browser,
  event
}) => {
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

  await judge.getByRole('button', { name: 'Question 4' }).click();
  await expect(judge.getByText('Question #4')).toBeVisible();
  await expect(row(1).getByText('auto 3')).toBeVisible();
  await expect(row(2).getByText('auto 2')).toBeVisible();

  // The judge accepts Lions' second name: their points win over the automatic 2.
  await row(2).getByRole('button', { name: 'Mark Answer as Correct' }).click();
  await expect(row(2).getByRole('spinbutton')).toHaveValue('3');
  await judge.getByRole('button', { name: 'Mark as Graded' }).click();
  await expect(judge.getByRole('button', { name: 'Reset Graded Status' })).toBeVisible();

  // Question 3, True/False: graded automatically.
  await judge.getByRole('button', { name: 'Question 3' }).click();
  await expect(row(1).getByText('auto 1')).toBeVisible();
  await expect(row(2).getByText('auto 1')).toBeVisible();

  // Results: Eagles 1 + 3, Lions 1 + 3 (the judge's points), out of 10.
  const results = await openEventPage(browser, event, 'results');
  const points = (name: string) => results.getByRole('row').filter({ hasText: name }).getByRole('cell').nth(4);

  await expect(points('Eagles')).toHaveText('4');
  await expect(points('Lions')).toHaveText('4');
  await expect(points('Águilas')).toHaveText('0');

  // A judge clearing the points brings the automatic grade back, and Results follow live.
  await judge.getByRole('button', { name: 'Question 4' }).click();
  await judge.getByRole('button', { name: 'Reset Graded Status' }).click();
  await row(2).getByRole('button', { name: 'Clear Points' }).click();
  await expect(row(2).getByText('auto 2')).toBeVisible();
  await expect(points('Lions')).toHaveText('3');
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
