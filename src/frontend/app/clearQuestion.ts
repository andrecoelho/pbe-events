// The confirmations for clearing one question's grades or answers (#96), the same on the Run, Grade and Questions
// pages.

export const clearGradesQuestion = (number: number) =>
  `Clear question ${number}’s grades? Judges will need to grade question ${number} again. The answers and their ` +
  'automatic points stay, and the answer key can be corrected until it’s graded again.';

export const clearAnswersQuestion = (number: number, teams: number) =>
  `Clear question ${number}’s answers? ${teams === 1 ? '1 team’s answer is' : `${teams} teams’ answers are`} ` +
  'deleted, with their grades. The question can be edited again. This can’t be undone.';
