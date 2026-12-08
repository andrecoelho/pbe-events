import { DisconnectedByOrganizer } from '@/frontend/components/DisconnectedByOrganizer';
import { autoGrade } from '@/autoGrade';
import { eventIdFromPath, eventUrl } from '@/eventUrls';
import { GradeValt, viewedPart, visibleQuestions } from '@/frontend/app/pages/grade/gradeValt';
import { CoverageGapsNote, hasJudges, JudgePicker } from '@/frontend/app/pages/grade/JudgeViews';
import type { GridQuestion } from '@/frontend/app/pages/questions/questionsGrid';
import { QuestionRows, QuestionsTableColumns, ShortHeader } from '@/frontend/app/pages/questions/QuestionsTableParts';
import type { RunQuestion } from '@/types';
import type { Snapshot } from 'valtio';
import { answerGradedText, questionGradedText } from '@/frontend/app/pages/grade/gradingText';
import { MyGrading } from '@/frontend/app/pages/grade/MyGrading';
import { answersInPart, gradingSummary, questionGradedState } from '@/grading';
import { partTeamIds } from '@/judgeAssignments';
import { FloatingTip } from '@/frontend/components/FloatingTip';
import { Icon } from '@/frontend/components/Icon';
import { LanguageBadge } from '@/frontend/components/LanguageBadge';
import { useEffect, useMemo } from 'react';
import { useSnapshot } from 'valtio';
import './Grade.css';
import { toast } from '@/frontend/components/Toast';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { clearGradesQuestion } from '@/frontend/app/clearQuestion';
import { pressShortcutButton, useShortcuts, type ShortcutGroup } from '@/frontend/components/Shortcuts';

const POINTS_INPUT = '.GradeAnswers .points-input';

// Moves to the points box `step` rows away from the focused one (the first or last when none has focus).
const focusPoints = (step: 1 | -1) => {
  const inputs = [...document.querySelectorAll<HTMLInputElement>(`${POINTS_INPUT}:not(:disabled)`)];
  const current = inputs.indexOf(document.activeElement as HTMLInputElement);
  const next = current === -1 ? (step === 1 ? inputs[0] : inputs.at(-1)) : inputs[current + step];

  if (!next) {
    return current !== -1;
  }

  next.focus();
  next.select();

  return true;
};

// Presses a button in the row of the focused points box.
const pressInRow = (name: string) => () => {
  const row = document.activeElement?.closest(POINTS_INPUT) ? document.activeElement.closest('tr') : null;

  return row ? pressShortcutButton(name, row) : false;
};

// Keyboard shortcuts (#17).
const SHORTCUTS: ShortcutGroup[] = [
  {
    title: 'Questions',
    shortcuts: [
      { keys: ['ArrowRight', ']'], label: 'Next question', action: 'next', allowIn: POINTS_INPUT },
      { keys: ['ArrowLeft', '['], label: 'Previous question', action: 'previous', allowIn: POINTS_INPUT },
      { keys: ['l'], label: 'Lock to grade', action: 'lock', allowIn: POINTS_INPUT }
    ]
  },
  {
    title: 'Grading',
    shortcuts: [
      { keys: ['ArrowDown'], label: 'Next team’s points', action: () => focusPoints(1), allowIn: POINTS_INPUT },
      { keys: ['ArrowUp'], label: 'Previous team’s points', action: () => focusPoints(-1), allowIn: POINTS_INPUT },
      { keys: ['c'], label: 'Correct (in a team’s points)', action: pressInRow('correct'), allowIn: POINTS_INPUT },
      { keys: ['x'], label: 'Incorrect (in a team’s points)', action: pressInRow('incorrect'), allowIn: POINTS_INPUT },
      {
        keys: ['a'],
        label: 'Confirm the automatic grade (in a team’s points)',
        action: pressInRow('confirm-auto'),
        allowIn: POINTS_INPUT
      },
      { keys: ['Shift+a'], label: 'Confirm all automatic grades', action: 'confirm-all', allowIn: POINTS_INPUT }
    ]
  }
];

// A question as the Run and Grade pages load it, in the Questions table's shape (a True/False key is 'true'/'false').
const gridQuestion = (question: Snapshot<RunQuestion>): GridQuestion => ({
  number: question.number,
  type: question.type,
  maxPoints: question.maxPoints,
  seconds: question.seconds,
  trueFalseAnswer: question.type === 'TF' ? question.translations[0]?.answer === 'true' : null,
  translations: Object.fromEntries(
    question.translations.map((translation) => [
      translation.languageCode,
      { prompt: translation.prompt, answer: translation.answer, clarification: translation.clarification }
    ])
  )
});

const init = () => {
  const url = new URL(window.location.href);
  const eventId = eventIdFromPath(url.pathname);
  const gradeValt = new GradeValt();

  if (eventId) {
    gradeValt.init(eventId).then((result) => {
      if (!result.ok) {
        toast.show({ message: result.error, type: 'error', persist: true });
      }
    });
  }

  const handleSelectQuestion = (event: React.MouseEvent<HTMLDivElement>) => {
    const questionId = event.currentTarget.getAttribute('data-question-id');

    if (questionId) {
      gradeValt.selectQuestion(questionId);
    }
  };

  const handleSelectNextQuestion = () => {
    gradeValt.selectNextQuestion();
  };

  const handleSelectPreviousQuestion = () => {
    gradeValt.selectPreviousQuestion();
  };

  const handlePointsChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const teamId = event.currentTarget.getAttribute('data-team-id');
    const questionId = event.currentTarget.getAttribute('data-question-id');
    const value = event.currentTarget.value;

    if (teamId && questionId) {
      const result = await gradeValt.updatePoints(questionId, teamId, value === '' ? null : parseInt(value));

      if (!result.ok) {
        toast.show({ type: 'error', message: result.error });
      }
    }
  };

  const handleGiveMaxPoints = async (event: React.MouseEvent<HTMLButtonElement>) => {
    const teamId = event.currentTarget.getAttribute('data-team-id');
    const questionId = event.currentTarget.getAttribute('data-question-id');

    if (teamId && questionId) {
      const result = await gradeValt.giveMaxPoints(questionId, teamId);

      if (!result.ok) {
        toast.show({ type: 'error', message: result.error });
      }
    }
  };

  const handleGiveZeroPoints = async (event: React.MouseEvent<HTMLButtonElement>) => {
    const teamId = event.currentTarget.getAttribute('data-team-id');
    const questionId = event.currentTarget.getAttribute('data-question-id');

    if (teamId && questionId) {
      const result = await gradeValt.giveZeroPoints(questionId, teamId);

      if (!result.ok) {
        toast.show({ type: 'error', message: result.error });
      }
    }
  };

  const handleClearPoints = async (event: React.MouseEvent<HTMLButtonElement>) => {
    const teamId = event.currentTarget.getAttribute('data-team-id');
    const questionId = event.currentTarget.getAttribute('data-question-id');

    if (teamId && questionId) {
      const result = await gradeValt.updatePoints(questionId, teamId, null);

      if (!result.ok) {
        toast.show({ type: 'error', message: result.error });
      }
    }
  };

  const handleConfirmAuto = async (event: React.MouseEvent<HTMLButtonElement>) => {
    const teamId = event.currentTarget.getAttribute('data-team-id');
    const questionId = event.currentTarget.getAttribute('data-question-id');

    if (teamId && questionId) {
      const result = await gradeValt.confirmAutoPoints(questionId, teamId);

      if (!result.ok) {
        toast.show({ type: 'error', message: result.error });
      }
    }
  };

  const handleConfirmAllAuto = async () => {
    if (gradeValt.store.selectedQuestion) {
      const result = await gradeValt.confirmAllAutoPoints(gradeValt.store.selectedQuestion.id);

      if (!result.ok) {
        toast.show({ type: 'error', message: result.error });
      }
    }
  };

  const handleLockQuestion = async () => {
    const question = gradeValt.store.selectedQuestion;

    if (question) {
      const result = await gradeValt.lockQuestion(question.id);

      if (!result.ok) {
        toast.show({ type: 'error', message: result.error });
      }
    }
  };

  const handleClearGrades = async () => {
    const question = gradeValt.store.selectedQuestion;

    if (!question || !(await confirmModal.open(clearGradesQuestion(question.number)))) {
      return;
    }

    const result = await gradeValt.clearQuestionGrades(question.id);

    toast.show(
      result.ok
        ? { message: `Question ${question.number}’s grades are cleared.`, type: 'success' }
        : { message: `Couldn’t clear the grades. ${result.error}`, type: 'error' }
    );
  };

  const handleReconnect = () => {
    gradeValt.connect();
  };

  return {
    gradeValt,
    handleSelectQuestion,
    handleSelectNextQuestion,
    handleSelectPreviousQuestion,
    handlePointsChange,
    handleGiveMaxPoints,
    handleGiveZeroPoints,
    handleClearPoints,
    handleConfirmAuto,
    handleConfirmAllAuto,
    handleLockQuestion,
    handleClearGrades,
    handleReconnect
  };
};

export const Grade = () => {
  const {
    gradeValt,
    handleSelectQuestion,
    handleSelectNextQuestion,
    handleSelectPreviousQuestion,
    handlePointsChange,
    handleGiveMaxPoints,
    handleGiveZeroPoints,
    handleClearPoints,
    handleConfirmAuto,
    handleConfirmAllAuto,
    handleLockQuestion,
    handleClearGrades,
    handleReconnect
  } = useMemo(init, []);

  const snap = useSnapshot(gradeValt.store, { sync: true });
  const { legend, legendButton } = useShortcuts(SHORTCUTS);

  const selectedQuestion = snap.selectedQuestion;

  const runStatusConfig = {
    not_started: { label: 'Not Started', color: 'badge-neutral' },
    in_progress: { label: 'In Progress', color: 'badge-info' },
    paused: { label: 'Paused', color: 'badge-warning' },
    completed: { label: 'Completed', color: 'badge-success' }
  };

  const statusInfo = runStatusConfig[snap.runStatus] || { label: snap.runStatus, color: 'badge-neutral' };
  const readyToGrade = snap.connectionState === 'connected' && selectedQuestion?.locked;
  const editDisabled = !readyToGrade;
  // An unlocked question with answers that teams aren't answering right now can be locked from here (#23: with
  // auto-lock off, questions stay unlocked until someone locks them).
  const activeItem = snap.activeItem;
  const canLock =
    snap.connectionState === 'connected' &&
    selectedQuestion !== null &&
    selectedQuestion !== undefined &&
    !selectedQuestion.locked &&
    Object.values(selectedQuestion.answers).some((answer) => answer.answerId) &&
    !(activeItem?.type === 'question' && activeItem.phase === 'prompt' && activeItem.id === selectedQuestion.id);
  // The part on screen (#28): a judge's assignment, or the judge an owner or admin is viewing; everything otherwise.
  const part = viewedPart(snap);
  const teamIds = partTeamIds(part);
  const questions = visibleQuestions(snap, snap.questions);
  // Each language's color, as set on the Languages page (#8).
  const languageColor = (code: string) => snap.parts.languages.find((language) => language.code === code)?.color;
  // The open question's teams in the part, answered or not.
  const rows = Object.values(selectedQuestion?.answers ?? {}).filter(
    (answer) => !teamIds || teamIds.has(answer.teamId)
  );

  // Who graded the open question's answers (#106), over the part.
  const selectedGrading = gradingSummary(answersInPart(selectedQuestion?.answers ?? {}, teamIds));
  // Automatic grades (#64) no one has confirmed or changed yet; a question is graded once all its answers are (#106).
  const pendingAuto = rows.filter(
    (answer) => answer.answerId && answer.points === null && answer.autoPoints !== null && !answer.grader
  ).length;
  // Judges' points or graders on the open question, which an owner or admin can clear (#96).
  const hasGrades = Object.values(selectedQuestion?.answers ?? {}).some(
    (answer) => answer.answerId && (answer.points !== null || answer.grader)
  );
  // True when the team's Fill in the blank answer only matched its key once accents were ignored.
  const accentsDiffer = (languageCode: string | null, answerText: string | null) => {
    const key = selectedQuestion?.translations.find((t) => t.languageCode === languageCode)?.answer;

    return (
      selectedQuestion?.type === 'FB' &&
      key !== undefined &&
      answerText !== null &&
      autoGrade('FB', key, answerText, selectedQuestion.maxPoints).accentsDiffer
    );
  };

  useEffect(() => gradeValt.cleanup, [gradeValt]);

  return (
    <div className='Grade flex-1 relative flex flex-col overflow-auto'>
      {snap.connectionState === 'stopped' && <DisconnectedByOrganizer />}
      {snap.initialized && snap.questions.length > 0 && (
        <MyGrading
          questions={questions}
          teamIds={teamIds}
          picker={hasJudges(snap) ? <JudgePicker store={snap} onView={gradeValt.setView} /> : undefined}
          gaps={hasJudges(snap) ? <CoverageGapsNote store={snap} /> : undefined}
          onSelect={gradeValt.selectQuestion}
        />
      )}
      <div className='flex-1 overflow-auto p-8 pt-4 place-items-center'>
        <div className='flex w-full h-[calc(100%-24px)]'>
          {/* The questions to pick from; none on an event without questions. */}
          <div className={questions.length > 0 ? 'question-list surface flex-none flex flex-wrap gap-1 p-2' : 'hidden'}>
            {questions.map((question) => {
              const isActive = snap.activeItem?.type === 'question' && snap.activeItem.id === question.id;
              const isSelected = snap.selectedQuestion?.id === question.id;
              const state = questionGradedState(question.answers, teamIds);
              const graded = state === 'full';
              const summary = gradingSummary(answersInPart(question.answers, teamIds));

              return (
                <div
                  key={question.id}
                  role='button'
                  aria-label={`Question ${question.number}`}
                  title={
                    state === 'partial'
                      ? `Partially graded: ${summary.graded} of ${summary.answered} teams graded`
                      : graded
                        ? 'Graded'
                        : undefined
                  }
                  aria-pressed={isSelected}
                  tabIndex={0}
                  className={`question-badge ${
                    graded && isActive
                      ? 'question-badge--active-graded'
                      : question.locked && isActive
                        ? 'question-badge--active-locked'
                        : isActive
                          ? 'question-badge--active'
                          : graded
                            ? 'question-badge--graded'
                            : state === 'partial'
                              ? 'question-badge--partial'
                              : question.locked
                                ? 'question-badge--locked'
                                : ''
                  } ${isSelected ? 'question-badge--selected' : ''}`}
                  data-question-id={question.id}
                  onClick={handleSelectQuestion}
                >
                  {question.number}
                </div>
              );
            })}
          </div>

          {snap.initialized && snap.questions.length === 0 && (
            <div className='flex-1 flex items-center justify-center'>
              <div className='surface text-center p-6'>
                <p className='text-base-content/80 text-lg mb-4'>
                  There are no questions in this event. Please add questions before grading.
                </p>
                <a href={eventUrl(snap.eventId, 'questions')} className='btn btn-primary'>
                  <Icon name='light-bulb' className='size-4' />
                  Configure Questions
                </a>
              </div>
            </div>
          )}

          {snap.initialized && selectedQuestion && (
            <div className='flex-2 pl-4'>
              <div className='surface text-2xl font-bold flex justify-between px-4 py-2'>
                <span>
                  Question #{selectedQuestion.number}
                  <span
                    className={`ml-3 text-sm font-normal ${selectedGrading.complete ? 'text-success' : 'text-base-content/70'}`}
                    aria-label='Graded by'
                  >
                    {questionGradedText(selectedGrading)}
                  </span>
                </span>
              </div>
              {/* The question as the Questions page shows it, read-only (#28). */}
              <table className='QuestionsTable surface table table-sm mt-4' aria-label='Question'>
                <QuestionsTableColumns />
                <QuestionRows
                  question={gridQuestion(selectedQuestion)}
                  languages={selectedQuestion.translations.map((translation) => translation.languageCode)}
                  badges
                  languageColor={languageColor}
                />
              </table>
              <div className={`surface w-fit mt-4 p-4 ${editDisabled ? 'opacity-50 pointer-events-none' : ''}`}>
                <h3 className='text-lg font-semibold mb-2'>Team Answers</h3>
                {/* In the Questions table's style (#28); the Points cells are tinted as the ones to edit. */}
                {/* As wide as its answers need, so the points sit next to them. */}
                <table className='QuestionsTable GradeAnswers table table-sm w-auto' aria-label='Team answers'>
                  <colgroup>
                    <col className='w-10' />
                    <col className='w-10' />
                    <col className='w-14' />
                    <col />
                    <col className='w-24' />
                    <col className='w-32' />
                  </colgroup>
                  <thead>
                    <tr>
                      <th className='col-number'>
                        <ShortHeader label='Team number'>#</ShortHeader>
                      </th>
                      <th className='text-center'>
                        <ShortHeader label='Challenged'>
                          <Icon name='face-frown' variant='solid' className='size-4' />
                        </ShortHeader>
                      </th>
                      <th className='col-language'>
                        <ShortHeader label='Language'>
                          <Icon name='language' className='size-4' />
                        </ShortHeader>
                      </th>
                      {/* At least a short answer's width; long answers wrap. */}
                      <th className='min-w-96 max-w-3xl'>Answer</th>
                      <th>Points</th>
                      <th className='text-center'>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((answer) => (
                      <tr key={answer.teamId}>
                        <td className='col-number'>{answer.teamNumber}</td>
                        <td className='text-center'>
                          {answer.challenged && (
                            <Icon name='face-frown' variant='solid' className='size-3.5 text-error inline' />
                          )}
                        </td>
                        <td className='col-language'>
                          {answer.languageCode && (
                            <LanguageBadge code={answer.languageCode} color={languageColor(answer.languageCode)} />
                          )}
                        </td>
                        <td>
                          {answer.answerText}
                          {accentsDiffer(answer.languageCode, answer.answerText) && (
                            <span
                              className='badge badge-warning badge-sm ml-2 font-sans'
                              title='Counted as correct, but the accents differ from the answer key'
                            >
                              accents differ
                            </span>
                          )}
                        </td>
                        <td
                          className={answer.answerId ? 'editable editable-tint points' : ''}
                          // Anywhere in the cell starts typing the points, as on the Questions page.
                          onClick={(e) => e.currentTarget.querySelector('input')?.focus()}
                        >
                          <div
                            className='flex items-center'
                            data-float-tip={answer.answerId ? answerGradedText(answer) : undefined}
                            data-testid={`points-${answer.teamNumber}`}
                          >
                            {answer.answerId && (
                              <input
                                type='number'
                                disabled={editDisabled}
                                className='points-input'
                                value={answer.points ?? ''}
                                data-team-id={answer.teamId}
                                data-question-id={selectedQuestion.id}
                                onChange={handlePointsChange}
                                min='0'
                                max={selectedQuestion.maxPoints}
                                placeholder={answer.autoPoints === null ? '' : String(answer.autoPoints)}
                              />
                            )}
                            {answer.answerId && answer.points === null && answer.autoPoints !== null && (
                              <span
                                className='badge badge-info badge-sm ml-2'
                                title='Graded automatically; confirm it or type the points to override'
                              >
                                auto {answer.autoPoints}
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <div className='flex justify-center'>
                            {answer.answerId &&
                              answer.points === null &&
                              answer.autoPoints !== null &&
                              !answer.grader && (
                                <button
                                  className='btn btn-ghost btn-xs btn-square'
                                  data-float-tip='Confirm Automatic Grade'
                                  data-team-id={answer.teamId}
                                  data-question-id={selectedQuestion.id}
                                  disabled={editDisabled}
                                  data-shortcut='confirm-auto'
                                  onClick={handleConfirmAuto}
                                  aria-label='Confirm Automatic Grade'
                                >
                                  <Icon name='check' className='size-3.5 text-info' />
                                </button>
                              )}
                            {answer.answerId && (
                              <button
                                className='btn btn-ghost btn-xs btn-square'
                                data-float-tip='Mark Answer as Correct'
                                data-team-id={answer.teamId}
                                data-question-id={selectedQuestion.id}
                                disabled={editDisabled}
                                data-shortcut='correct'
                                onClick={handleGiveMaxPoints}
                                aria-label='Mark Answer as Correct'
                              >
                                <Icon name='hand-thumb-up' className='size-3.5 text-success' />
                              </button>
                            )}
                            {answer.answerId && (
                              <button
                                className='btn btn-ghost btn-xs btn-square'
                                data-float-tip='Mark Answer as Incorrect'
                                data-team-id={answer.teamId}
                                data-question-id={selectedQuestion.id}
                                disabled={editDisabled}
                                data-shortcut='incorrect'
                                onClick={handleGiveZeroPoints}
                                aria-label='Mark Answer as Incorrect'
                              >
                                <Icon name='hand-thumb-down' className='size-3.5 text-error' />
                              </button>
                            )}
                            {answer.answerId && (
                              <button
                                className='btn btn-ghost btn-xs btn-square'
                                data-float-tip='Clear Points'
                                data-team-id={answer.teamId}
                                data-question-id={selectedQuestion.id}
                                disabled={editDisabled}
                                onClick={handleClearPoints}
                                aria-label='Clear Points'
                              >
                                <Icon name='x-circle' className='size-3.5 text-amber-600' />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      <FloatingTip />
      <footer className='bg-base-200 text-base-content p-4 flex flex-none justify-between items-center shadow-md-top z-1'>
        <div className='flex gap-2 items-center'>
          <button
            className='btn btn-neutral'
            data-shortcut='previous'
            disabled={snap.connectionState !== 'connected'}
            onClick={handleSelectPreviousQuestion}
          >
            <Icon name='chevron-left' className='size-4' />
            Previous
          </button>

          <button
            className='btn btn-neutral'
            data-shortcut='next'
            disabled={snap.connectionState !== 'connected'}
            onClick={handleSelectNextQuestion}
          >
            Next
            <Icon name='chevron-right' className='size-4' />
          </button>
        </div>

        {snap.connectionState === 'connecting' && (
          <span className='alert alert-info w-lg'>
            <Icon name='information-circle' className='size-5' />
            Connecting to event &hellip;
          </span>
        )}

        {snap.connectionState === 'error' && (
          <span className='alert alert-error w-lg'>
            <Icon name='x-circle' className='size-5' />
            Connection error.
            <button className='btn btn-primary btn-xs' onClick={handleReconnect}>
              <Icon name='arrow-path' className='size-3' />
              Reconnect
            </button>
          </span>
        )}

        {snap.connectionState === 'offline' && (
          <span className='alert alert-warning w-lg'>
            <Icon name='exclamation-triangle' className='size-5' />
            Your internet is down.
          </span>
        )}

        {snap.connectionState === 'connected' && (
          <span className={`badge ${statusInfo.color} ml-6`}>{statusInfo.label}</span>
        )}

        <div className='flex gap-2 items-center'>
          {snap.canClearGrades && hasGrades && (
            <button
              className='btn btn-outline btn-error'
              disabled={snap.connectionState !== 'connected'}
              onClick={handleClearGrades}
            >
              <Icon name='arrow-path' className='size-4' />
              Clear Grades
            </button>
          )}
          {canLock && (
            <button className='btn btn-warning' data-shortcut='lock' onClick={handleLockQuestion}>
              <Icon name='lock-closed' className='size-4' />
              Lock to Grade
            </button>
          )}
          {pendingAuto > 0 && (
            <button
              className='btn btn-info'
              data-shortcut='confirm-all'
              disabled={!readyToGrade}
              onClick={handleConfirmAllAuto}
            >
              <Icon name='check' className='size-4' />
              Confirm {pendingAuto} automatic {pendingAuto === 1 ? 'grade' : 'grades'}
            </button>
          )}
          {legendButton}
        </div>
      </footer>
      {legend}
    </div>
  );
};

Grade.displayName = 'Grade';
