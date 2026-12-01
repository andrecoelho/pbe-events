import { autoGrade } from '@/autoGrade';
import { eventIdFromPath, eventUrl } from '@/eventUrls';
import { GradeValt } from '@/frontend/app/pages/grade/gradeValt';
import { answerGradedText, questionGradedText } from '@/frontend/app/pages/grade/gradingText';
import { MyGrading } from '@/frontend/app/pages/grade/MyGrading';
import { answersInPart, gradingSummary, isQuestionGraded } from '@/grading';
import { Icon } from '@/frontend/components/Icon';
import { useEffect, useMemo } from 'react';
import { useSnapshot } from 'valtio';
import './Grade.css';
import { toast } from '@/frontend/components/Toast';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { clearGradesQuestion } from '@/frontend/app/clearQuestion';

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

  const handleMarkQuestionAsGraded = async () => {
    if (gradeValt.store.selectedQuestion) {
      const result = await gradeValt.markQuestionGraded(gradeValt.store.selectedQuestion.id);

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
    handleMarkQuestionAsGraded,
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
    handleMarkQuestionAsGraded,
    handleLockQuestion,
    handleClearGrades,
    handleReconnect
  } = useMemo(init, []);

  const snap = useSnapshot(gradeValt.store, { sync: true });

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
  // Who graded the open question's answers (#106), over the judge's part (every team until #28).
  const selectedGrading = gradingSummary(answersInPart(selectedQuestion?.answers ?? {}));
  const ungraded = selectedGrading.answered - selectedGrading.graded;
  // Automatic grades (#64) no one has confirmed, changed or accepted with Mark graded (#106) yet.
  const pendingAuto = Object.values(selectedQuestion?.answers ?? {}).filter(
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
    <div className='Grade bg-base-100/95 flex-1 relative flex flex-col overflow-auto'>
      {snap.initialized && snap.questions.length > 0 && (
        <MyGrading questions={snap.questions} onSelect={gradeValt.selectQuestion} />
      )}
      <div className='flex-1 overflow-auto p-8 pt-4 place-items-center'>
        <div className='flex w-full h-[calc(100%-24px)]'>
          <div className='flex-none flex flex-col flex-wrap gap-1 p-2'>
            {snap.questions.map((question) => {
              const isActive = snap.activeItem?.type === 'question' && snap.activeItem.id === question.id;
              const isSelected = snap.selectedQuestion?.id === question.id;
              const graded = isQuestionGraded(question.answers);

              return (
                <div
                  key={question.id}
                  role='button'
                  aria-label={`Question ${question.number}`}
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
              <div className='text-center'>
                <p className='text-neutral-500 text-lg mb-4'>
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
              <div className='text-2xl font-bold flex justify-between'>
                <span>
                  Question #{selectedQuestion.number}
                  <span
                    className={`ml-3 text-sm font-normal ${selectedGrading.complete ? 'text-success' : 'text-base-content/70'}`}
                    aria-label='Graded by'
                  >
                    {questionGradedText(selectedGrading)}
                  </span>
                </span>
                <div className='flex gap-4'>
                  <span className='badge badge-xl bg-neutral/50 text-base-content/80'>
                    {selectedQuestion.maxPoints} pts.
                  </span>
                  <span className='badge badge-xl bg-neutral/70 text-base-content/80'>
                    {selectedQuestion.seconds} secs.
                  </span>
                </div>
              </div>
              {selectedQuestion.translations.map((translation) => (
                <fieldset
                  key={translation.languageCode}
                  className='fieldset bg-neutral/30 border-neutral-400 rounded-lg border mt-2 p-2 text-sm'
                >
                  <legend className='fieldset-legend'>
                    {translation.languageName} ({translation.languageCode.toUpperCase()})
                  </legend>
                  <div>{translation.prompt}</div>
                  <div className='border-t-1 border-dashed border-neutral-400 mt-2 pt-2'>
                    <span className='font-extralight'>Answer:</span>
                    &nbsp;
                    <span className='badge bg-success/20'>
                      {translation.answer}
                      &nbsp;
                      {translation.clarification ? `(${translation.clarification})` : ''}
                    </span>
                  </div>
                </fieldset>
              ))}

              <div className={`mt-4 ${editDisabled ? 'opacity-50 pointer-events-none' : ''}`}>
                <h3 className='text-lg font-semibold mb-2'>Team Answers</h3>
                <table className='table table-zebra w-full'>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th className='text-center'>
                        <Icon name='face-frown' variant='solid' className='size-5 inline' />
                      </th>
                      <th className='text-center'>
                        <Icon name='language' className='size-5 inline' />
                      </th>
                      <th>Answer</th>
                      <th>Points</th>
                      <th className='text-center'>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {Object.entries(selectedQuestion.answers).map(([key, answer]) => (
                      <tr key={key}>
                        <td>{answer.teamNumber}</td>
                        <td className='text-center'>
                          {answer.challenged && (
                            <Icon name='face-frown' variant='solid' className='size-5 text-error inline' />
                          )}
                        </td>
                        <td className='font-mono text-xs text-center'>
                          {answer.languageCode && (
                            <span className='badge badge-neutral'>{answer.languageCode.toUpperCase()}</span>
                          )}
                        </td>
                        <td className='font-mono text-base'>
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
                        <td>
                          <div
                            className={answer.answerId ? 'tooltip tooltip-neutral' : ''}
                            data-tip={answer.answerId ? answerGradedText(answer) : undefined}
                            data-testid={`points-${answer.teamNumber}`}
                          >
                            {answer.answerId && (
                              <input
                                type='number'
                                disabled={editDisabled}
                                className='input input-sm input-bordered w-20 font-mono text-base'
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
                        <td className='flex gap-2 justify-center'>
                          {answer.answerId &&
                            answer.points === null &&
                            answer.autoPoints !== null &&
                            !answer.grader && (
                              <button
                                className='tooltip tooltip-neutral'
                                data-tip='Confirm Automatic Grade'
                                data-team-id={answer.teamId}
                                data-question-id={selectedQuestion.id}
                                disabled={editDisabled}
                                onClick={handleConfirmAuto}
                                aria-label='Confirm Automatic Grade'
                              >
                                <Icon name='check' className='size-6 cursor-pointer text-info hover:brightness-150' />
                              </button>
                            )}
                          {answer.answerId && (
                            <button
                              className='tooltip tooltip-neutral'
                              data-tip='Mark Answer as Correct'
                              data-team-id={answer.teamId}
                              data-question-id={selectedQuestion.id}
                              disabled={editDisabled}
                              onClick={handleGiveMaxPoints}
                              aria-label='Mark Answer as Correct'
                            >
                              <Icon
                                name='hand-thumb-up'
                                className='size-6 cursor-pointer text-success hover:brightness-150'
                              />
                            </button>
                          )}
                          {answer.answerId && (
                            <button
                              className='tooltip tooltip-neutral'
                              data-tip='Mark Answer as Incorrect'
                              data-team-id={answer.teamId}
                              data-question-id={selectedQuestion.id}
                              disabled={editDisabled}
                              onClick={handleGiveZeroPoints}
                              aria-label='Mark Answer as Incorrect'
                            >
                              <Icon
                                name='hand-thumb-down'
                                className='size-6 cursor-pointer text-error hover:brightness-150'
                              />
                            </button>
                          )}
                          {answer.answerId && (
                            <button
                              className='tooltip tooltip-neutral'
                              data-tip='Clear Points'
                              data-team-id={answer.teamId}
                              data-question-id={selectedQuestion.id}
                              disabled={editDisabled}
                              onClick={handleClearPoints}
                              aria-label='Clear Points'
                            >
                              <Icon
                                name='x-circle'
                                className='size-6 cursor-pointer text-amber-600 hover:brightness-150'
                              />
                            </button>
                          )}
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

      <footer className='bg-base-200 text-base-content p-4 flex flex-none justify-between items-center shadow-md-top z-1'>
        <div className='flex gap-2 items-center'>
          <button
            className='btn btn-neutral'
            disabled={snap.connectionState !== 'connected'}
            onClick={handleSelectPreviousQuestion}
          >
            <Icon name='chevron-left' className='size-4' />
            Previous
          </button>

          <button
            className='btn btn-neutral'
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

        <div className='flex gap-2'>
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
            <button className='btn btn-warning' onClick={handleLockQuestion}>
              <Icon name='lock-closed' className='size-4' />
              Lock to Grade
            </button>
          )}
          {pendingAuto > 0 && (
            <button className='btn btn-info' disabled={!readyToGrade} onClick={handleConfirmAllAuto}>
              <Icon name='check' className='size-4' />
              Confirm {pendingAuto} automatic {pendingAuto === 1 ? 'grade' : 'grades'}
            </button>
          )}
          {ungraded > 0 && (
            <button className='btn btn-success' disabled={!readyToGrade} onClick={handleMarkQuestionAsGraded}>
              <Icon name='academic-cap' className='size-4' />
              Mark as Graded
            </button>
          )}
        </div>
      </footer>
    </div>
  );
};

Grade.displayName = 'Grade';
