import { DisconnectedByOrganizer } from '@/frontend/components/DisconnectedByOrganizer';
import { QUESTION_PHASES, sameItem } from '@/activeItems';
import { eventIdFromPath, eventUrl } from '@/eventUrls';
import { clearAnswersQuestion } from '@/frontend/app/clearQuestion';
import { isQuestionGraded } from '@/grading';
import type { TeamStatus } from '@/frontend/app/pages/runs/runValt';
import { adjacentIndex, isInControl, RunValt, RunValtContext } from '@/frontend/app/pages/runs/runValt';
import { HostControl } from '@/frontend/app/pages/runs/HostControl';
import { ReplacePauseSlideButton } from '@/frontend/app/pages/runs/PausePanel';
import { NotLiveBanner } from '@/frontend/app/pages/runs/NotLiveBanner';
import { LOCKED_COLOR, RunNavigator, UNLOCKED_COLOR } from '@/frontend/app/pages/runs/RunNavigator';
import { RunSettingsPanel } from '@/frontend/app/pages/runs/RunSettingsPanel';
import { TimerControls } from '@/frontend/app/pages/runs/TimerControls';
import { OFFLINE_REASON_ICONS, OfflineReasonBadge, TeamAway, TeamMenu } from '@/frontend/app/pages/runs/TeamMenu';
import { ActiveItemScreen } from '@/frontend/components/ActiveItemScreens/ActiveItemScreen';
import { confirmModal } from '@/frontend/components/ConfirmModal';
import { FloatingTip } from '@/frontend/components/FloatingTip';
import { Icon } from '@/frontend/components/Icon';
import { toast } from '@/frontend/components/Toast';
import { useShortcuts, type ShortcutGroup } from '@/frontend/components/Shortcuts';
import { useEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import { OFFLINE_REASON_LABELS, type TeamOfflineReason } from '@/types';
import logo from '@/assets/PBE-logo_600px.png';
import { useSnapshot } from 'valtio';
import './Run.css';

const TEAM_STATE_CLASSES: Record<TeamStatus['status'], string> = {
  offline: 'team-badge--offline',
  connected: 'team-badge--connected'
};

const RESET_MENU_ID = 'Run__reset-menu';

const OFFLINE_REASONS: TeamOfflineReason[] = ['left_page', 'dropped', 'disconnected'];

// One entry of the team badges' legend: an example badge and what it means.
function LegendItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className='flex items-center gap-2'>
      <span className='inline-flex shrink-0'>{children}</span>
      <span>{label}</span>
    </div>
  );
}

// Keyboard shortcuts (#17). Starting, pausing, completing and resetting the event have none, so that a stray key
// can't stop the event or erase anything; a device that observes (#93) has only the buttons for browsing.
const SHORTCUTS: ShortcutGroup[] = [
  {
    title: 'Moving',
    shortcuts: [
      { keys: ['ArrowRight', ' '], label: 'Next', action: 'next' },
      { keys: ['ArrowLeft'], label: 'Previous', action: 'previous' },
      { keys: ['o'], label: 'Show or hide the outline', action: 'outline' },
      { keys: ['Enter'], label: 'Show this (while browsing)', action: 'show-this' },
      { keys: ['Escape'], label: 'Back to live (while browsing)', action: 'back-to-live' }
    ]
  },
  {
    title: 'Question',
    shortcuts: [
      { keys: ['l'], label: 'Lock or unlock the question', action: 'lock' },
      { keys: ['t'], label: 'Pause or resume the timer', action: 'timer-pause' },
      { keys: ['r'], label: 'Restart the timer', action: 'timer-restart' }
    ]
  }
];

const formatTeamNumber = (value: number) => value.toString().padStart(2, '0');

const init = () => {
  const valt = new RunValt();
  const url = new URL(window.location.href);
  const eventId = eventIdFromPath(url.pathname);

  if (eventId) {
    valt.init(eventId).then((result) => {
      if (!result.ok) {
        toast.show({ message: result.error, type: 'error', persist: true });
      }
    });
  }

  const handleStartEvent = async () => {
    await valt.updateRunStatus('in_progress');
  };

  const handlePauseEvent = async () => {
    await valt.updateRunStatus('paused');
  };

  const handleResumeEvent = async () => {
    await valt.updateRunStatus('in_progress');
  };

  const handleCompleteEvent = async () => {
    await valt.updateRunStatus('completed');
  };

  const closeResetMenu = () => document.getElementById(RESET_MENU_ID)?.hidePopover();

  // Starting over is three separate actions (#26): a second group of teams keeps the first group's answers and is
  // graded with them, so going back to the start doesn't unlock or erase anything.
  const handleBackToStart = async () => {
    closeResetMenu();

    const confirmed = await confirmModal.open(
      'Go back to the start? Answers and locked questions stay as they are. To run the event again for another ' +
        'group of teams, also unlock all questions.'
    );

    if (confirmed) {
      await valt.updateRunStatus('not_started');
    }
  };

  const handleUnlockAllQuestions = async () => {
    closeResetMenu();

    const confirmed = await confirmModal.open(
      'Unlock all questions? Teams can answer every question again. Answers already given are kept with their ' +
        'grades; a team that answers again replaces its answer, which then needs grading again.'
    );

    if (!confirmed) {
      return;
    }

    const result = await valt.unlockAllQuestions();

    toast.show(
      result.ok
        ? { message: 'All questions are unlocked.', type: 'success' }
        : { message: `Couldn’t unlock the questions. ${result.error}`, type: 'error' }
    );
  };

  const handleEraseAllAnswers = async (answerCount: number) => {
    closeResetMenu();

    const confirmed = await confirmModal.open(
      `Erase all ${answerCount === 1 ? '1 answer' : `${answerCount} answers`} and their grades? Every question ` +
        'is unlocked too. This can’t be undone.'
    );

    if (!confirmed) {
      return;
    }

    const result = await valt.eraseAllAnswers();

    toast.show(
      result.ok
        ? { message: 'All answers are erased.', type: 'success' }
        : { message: `Couldn’t erase the answers. ${result.error}`, type: 'error' }
    );
  };

  // One question's answers (#96): the question can be edited again and teams can answer it afresh once unlocked.
  const handleClearQuestionAnswers = async () => {
    // The question this device is looking at: the live one, or any other while browsing (#24).
    const activeItem = valt.store.detached ? valt.store.items[valt.store.currentIndex] : valt.store.run.activeItem;

    if (activeItem?.type !== 'question' || activeItem.phase === 'reading') {
      return;
    }

    const count = Object.values(activeItem.answers).filter((answer) => answer.answerId != null).length;
    const confirmed = await confirmModal.open(clearAnswersQuestion(activeItem.number, count));

    if (!confirmed) {
      return;
    }

    const result = await valt.clearQuestionAnswers(activeItem.id);

    toast.show(
      result.ok
        ? { message: `Question ${activeItem.number}’s answers are cleared.`, type: 'success' }
        : { message: `Couldn’t clear the answers. ${result.error}`, type: 'error' }
    );
  };

  const handlePreviousEvent = async () => {
    valt.previous();
  };

  const handleNextEvent = async () => {
    valt.next();
  };

  const handleLockQuestion = async () => {
    const activeItem = valt.store.run.activeItem;

    if (activeItem?.type === 'question' && activeItem.phase !== 'reading') {
      valt.lockQuestion(activeItem.id, true);
    }
  };

  const handleUnlockQuestion = async () => {
    const activeItem = valt.store.run.activeItem;

    if (activeItem?.type === 'question' && activeItem.phase !== 'reading') {
      valt.lockQuestion(activeItem.id, false);
    }
  };

  const handleRemoveTimer = async () => {
    valt.removeTimer();
  };

  const handleRestartTimer = async (seconds?: number) => {
    valt.startTimer(seconds);
  };

  const handleReconnect = () => {
    valt.connect();
  };

  const handleShowThis = async () => {
    await valt.showThis();
  };

  const handleBackToLive = () => {
    valt.backToLive();
  };

  return {
    valt,
    handleStartEvent,
    handlePauseEvent,
    handleResumeEvent,
    handleCompleteEvent,
    handleBackToStart,
    handleUnlockAllQuestions,
    handleEraseAllAnswers,
    handleClearQuestionAnswers,
    handlePreviousEvent,
    handleNextEvent,
    handleLockQuestion,
    handleUnlockQuestion,
    handleRemoveTimer,
    handleRestartTimer,
    handleReconnect,
    handleShowThis,
    handleBackToLive
  };
};

export const Run = () => {
  const {
    valt,
    handleStartEvent,
    handlePauseEvent,
    handleResumeEvent,
    handleCompleteEvent,
    handleBackToStart,
    handleUnlockAllQuestions,
    handleEraseAllAnswers,
    handleClearQuestionAnswers,
    handlePreviousEvent,
    handleNextEvent,
    handleLockQuestion,
    handleUnlockQuestion,
    handleRemoveTimer,
    handleRestartTimer,
    handleReconnect,
    handleShowThis,
    handleBackToLive
  } = useMemo(init, []);

  const snap = useSnapshot(valt.store);
  const { legend, legendButton } = useShortcuts(SHORTCUTS);
  // The screen and teams column, which the event outline lines up with (#24).
  const screenColumnRef = useRef<HTMLDivElement>(null);

  // What Reset can still do (#26): questions to unlock and answers to erase.
  const { lockedCount, answerCount } = useMemo(() => {
    let locked = 0;
    let answers = 0;

    for (const item of snap.items) {
      if (item.type === 'question' && item.phase === 'answer') {
        locked += item.locked ? 1 : 0;
        // Every team has a slot; only those with an answerId hold an answer.
        answers += Object.values(item.answers ?? {}).filter((answer) => answer?.answerId).length;
      }
    }

    return { lockedCount: locked, answerCount: answers };
  }, [snap.items]);

  const canReset = lockedCount > 0 || answerCount > 0;

  const activeTeamsCount = useMemo(
    () => Object.values(snap.teams).filter((t) => t.status === 'connected').length,
    [snap.teams]
  );

  // How many teams have answered the question on screen (null when no question's answers are showing).
  const onScreen = snap.run.activeItem;
  const answeredCount =
    onScreen?.type === 'question' && onScreen.phase !== 'reading'
      ? Object.values(onScreen.answers).filter((answer) => answer.answerId != null).length
      : null;

  // Browsing away from the live item (#24): the page shows the viewed item; live controls move to the banner.
  const detached = snap.detached;
  const browsed = snap.items[snap.currentIndex];
  // Browsing can land on the live item and stay detached: the screen then shows it as it is live (its timer).
  const viewingLive = !detached || (!!browsed && !!snap.run.activeItem && sameItem(browsed, snap.run.activeItem));
  const viewed = viewingLive ? snap.run.activeItem : (browsed ?? null);
  const viewedAnsweredCount =
    viewed?.type === 'question' && viewed.phase !== 'reading'
      ? Object.values(viewed.answers).filter((answer) => answer.answerId != null).length
      : null;
  const canShowThis = snap.run.status === 'in_progress' || snap.run.status === 'paused';

  const sortedTeams = useMemo(
    () =>
      Object.keys(snap.teams).sort((a, b) => {
        const teamA = snap.teams[a]!;
        const teamB = snap.teams[b]!;

        return teamA.number === teamB.number ? 0 : teamA.number < teamB.number ? -1 : 1;
      }),
    [snap.teams]
  );

  useEffect(() => valt.cleanup, [valt]);

  const isConnected = snap.connectionState === 'connected';
  const hasQuestions = snap.items.some((item) => item.type === 'question');
  // Browsing, Previous and Next stop only at the chosen steps (#24): the ends are where none is left.
  // One controlling host (#93): a device that observes only browses (Previous and Next move its own view).
  const inControl = isInControl(snap);
  const canControl = isConnected && inControl;
  const browsing = detached || !inControl;
  const stepsForMoving = browsing ? snap.browseSteps : QUESTION_PHASES;
  const isFirstItem = adjacentIndex(snap.items, snap.currentIndex, -1, stepsForMoving) === -1;
  const isLastItem = adjacentIndex(snap.items, snap.currentIndex, 1, stepsForMoving) === -1;
  const isPrompting = snap.run.activeItem?.type === 'question' && snap.run.activeItem.phase === 'prompt';
  // Next is allowed once the time is up, straight away when the question has no timer, or any time when the host
  // allows Next before time is up (#23; the server checks it too).
  const isTimeUp =
    isPrompting &&
    (snap.settings.earlyNext ||
      snap.run.activeItem.isTimeUp ||
      (snap.run.activeItem.endsAt === null && snap.run.activeItem.pausedMs === null));

  return (
    <RunValtContext.Provider value={valt}>
      {snap.connectionState === 'stopped' && <DisconnectedByOrganizer />}
      <div className='Run bg-base-100/95 flex-1 relative flex flex-col overflow-auto'>
        <div className='flex-1 overflow-auto p-8 pt-4 flex flex-wrap justify-center items-start gap-4'>
          {snap.initialized && hasQuestions && <RunNavigator alignTo={screenColumnRef} />}

          <div ref={screenColumnRef} className='w-200 relative'>
            {snap.initialized && hasQuestions && isConnected && <HostControl />}

            {detached && <NotLiveBanner viewingLive={viewingLive} />}

            {/* Nothing to run yet (#52): say what's missing instead of showing a run with no controls. */}
            {snap.initialized && !hasQuestions && (
              <div role='alert' className='alert alert-info w-200 mb-4'>
                <Icon name='information-circle' className='size-6' />
                {Object.keys(snap.languages).length === 0 ? (
                  <span>
                    This event has no languages or questions yet, so there’s nothing to run. Start by{' '}
                    <a className='link' href={eventUrl(snap.eventId, 'languages')}>
                      adding a language
                    </a>
                    .
                  </span>
                ) : (
                  <span>
                    This event has no questions yet, so there’s nothing to run.{' '}
                    <a className='link' href={eventUrl(snap.eventId, 'questions')}>
                      Add questions
                    </a>{' '}
                    first.
                  </span>
                )}
              </div>
            )}

            {/* Current Slide */}
            <section
              aria-label={detached ? 'Not live' : 'On screen'}
              className={`card shadow-md w-200 h-150 bg-primary relative flex items-center justify-center ${
                detached ? 'outline-[6px] outline-offset-4 outline-dashed outline-amber-700' : ''
              }`}
            >
              <img src={logo} className='opacity-10' />
              <ActiveItemScreen
                activeItem={viewed}
                languages={snap.languages}
                runStatus={viewingLive ? snap.run.status : 'in_progress'}
                pause={snap.run.pause}
                completion={snap.run.completion}
                preview={!viewingLive}
              />
              {/* Paused on a pause slide (#25): show the pause message instead. */}
              {viewingLive &&
                canControl &&
                snap.run.status === 'paused' &&
                snap.run.activeItem?.type === 'pause' &&
                !snap.run.pause.replaced && <ReplacePauseSlideButton />}
            </section>

            {/* Team connection status */}
            <div
              className={`card shadow-xl w-200 mt-4 overflow-hidden ${
                snap.connectionState !== 'connected' ? 'opacity-50 pointer-events-none' : ''
              }`}
            >
              {/* Header with accent gradient effect */}
              <div className='relative bg-gradient-to-r from-accent via-amber-400 to-orange-400 p-4'>
                <div className='absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_var(--tw-gradient-stops))] from-white/25 via-transparent to-transparent' />
                <div className='relative flex items-center justify-between text-accent-content'>
                  <div className='flex items-baseline gap-2'>
                    <span className='text-sm uppercase tracking-wide opacity-70'>Teams</span>
                    <span className='text-sm font-semibold'>CONNECTION STATUS</span>
                  </div>
                  <div className='flex gap-2'>
                    {answeredCount !== null && (
                      <div className='badge bg-black/10 border-black/20 text-accent-content font-semibold px-3 py-2'>
                        {answeredCount} answered
                      </div>
                    )}
                    <div className='badge bg-black/10 border-black/20 text-accent-content font-semibold px-3 py-2'>
                      {activeTeamsCount} active
                    </div>
                  </div>
                </div>
              </div>
              {/* White body for team badges */}
              <div className={`bg-base-100 p-5 ${snap.connectionState !== 'connected' ? 'opacity-50' : ''}`}>
                <div className='flex flex-wrap gap-3'>
                  {sortedTeams.map((teamId) => {
                    const team = snap.teams[teamId]!;
                    const activeItem = snap.run.activeItem;
                    const isQuestion = activeItem?.type === 'question';

                    const teamHasAnswer =
                      isQuestion && activeItem.phase !== 'reading' && activeItem.answers[teamId]?.answerId != null;

                    const isBadgeAllowed =
                      activeItem?.type === 'question' &&
                      (activeItem.phase === 'answer' || (activeItem.phase === 'prompt' && teamHasAnswer));

                    const teamChallenged =
                      isQuestion && activeItem.phase === 'answer' && activeItem.answers[teamId]?.challenged === true;

                    const stateClass = TEAM_STATE_CLASSES[team.status] ?? TEAM_STATE_CLASSES.offline;

                    return (
                      <div key={teamId} className='flex flex-col items-center gap-0.5'>
                        <TeamMenu team={team} awayDetection={snap.settings.awayDetection} readOnly={!canControl}>
                          <span className={`team-badge ${stateClass}`}>{formatTeamNumber(team.number)}</span>
                          <OfflineReasonBadge team={team} />
                          {isBadgeAllowed && teamHasAnswer && (
                            <span className='team-badge-check'>
                              <Icon name='check' className='size-3' />
                            </span>
                          )}
                          {isBadgeAllowed && !teamHasAnswer && (
                            <span className='team-badge-no-answer'>
                              <Icon name='x-mark' className='size-3' />
                            </span>
                          )}
                          {teamChallenged && (
                            <span className='team-badge-challenged'>
                              <Icon name='face-frown' variant='solid' className='size-3' />
                            </span>
                          )}
                        </TeamMenu>
                        <TeamAway team={team} awayDetection={snap.settings.awayDetection} />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* What the team badges do, under them: outside the column's height, so the outline (sized to the column)
                still ends with the teams. */}
            <p className='absolute top-full left-0 mt-2 flex items-center gap-2 text-xs text-base-content/70'>
              <Icon name='key' className='size-4' />
              Click a team for its join code, or to disconnect it.
            </p>
          </div>

          {/* The run's settings (#23), with the team badges' legend under them: to the right of the slide and teams on a
              wide screen, above them on a narrower one. */}
          <div className='flex flex-col gap-3 w-200 order-first min-[75rem]:order-none min-[75rem]:w-72'>
            {snap.initialized && hasQuestions && <RunSettingsPanel readOnly={!canControl} />}

            {/* The team badges' legend (#110): the team's status, then the badges on its corners. */}
            <div
              className={`px-1 text-xs text-base-content/70 flex flex-col gap-3 ${
                snap.connectionState !== 'connected' ? 'opacity-50' : ''
              }`}
            >
              <div className='flex flex-col gap-2'>
                <span className='font-semibold'>Team status</span>
                <div className='flex flex-wrap gap-x-6 gap-y-2'>
                  <LegendItem label='Offline'>
                    <span className='team-badge team-badge--sm team-badge--offline'>04</span>
                  </LegendItem>
                  <LegendItem label='Online'>
                    <span className='team-badge team-badge--sm team-badge--connected'>23</span>
                  </LegendItem>
                </div>
              </div>
              <div className='flex flex-col gap-2'>
                <span className='font-semibold'>Badges</span>
                <div className='grid grid-cols-2 gap-x-4 gap-y-2'>
                  <LegendItem label='Answer'>
                    <span className='team-badge-check legend-icon'>
                      <Icon name='check' />
                    </span>
                  </LegendItem>
                  <LegendItem label='No answer'>
                    <span className='team-badge-no-answer legend-icon'>
                      <Icon name='x-mark' />
                    </span>
                  </LegendItem>
                  <LegendItem label='Challenged'>
                    <span className='team-badge-challenged legend-icon'>
                      <Icon name='face-frown' variant='solid' />
                    </span>
                  </LegendItem>
                  {OFFLINE_REASONS.map((reason) => (
                    <LegendItem key={reason} label={OFFLINE_REASON_LABELS[reason]}>
                      <span className={`team-badge-offline-reason team-badge-offline-reason--${reason} legend-icon`}>
                        <Icon name={OFFLINE_REASON_ICONS[reason]} />
                      </span>
                    </LegendItem>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>

        <footer className='bg-base-200 text-base-content p-4 flex flex-none justify-between items-center shadow-md-top'>
          <div className='flex gap-2'>
            {canControl && snap.run.status === 'not_started' && (
              <button className='btn btn-success' onClick={handleStartEvent}>
                <Icon name='play' className='size-4' />
                Start
              </button>
            )}
            {canControl && snap.run.status === 'paused' && (
              <button
                className='btn btn-success'
                onClick={handleResumeEvent}
                title={snap.run.activeItem?.type === 'pause' ? 'Resume with the item after the pause slide' : undefined}
              >
                <Icon name='play' className='size-4' />
                Resume
              </button>
            )}
            {canControl && snap.run.status === 'in_progress' && (
              <button className='btn btn-info' onClick={handlePauseEvent}>
                <Icon name='pause' className='size-4' />
                Pause
              </button>
            )}
            {canControl && snap.run.status !== 'completed' && snap.run.status !== 'not_started' && (
              <button className='btn btn-error' onClick={handleCompleteEvent}>
                <Icon name='stop' className='size-4' />
                Complete
              </button>
            )}
            {canControl && (snap.run.status === 'completed' || (snap.run.status === 'not_started' && canReset)) && (
              <div className='flex'>
                <button
                  className='btn btn-warning'
                  popoverTarget={RESET_MENU_ID}
                  style={{ anchorName: '--run-reset-menu' } as CSSProperties}
                >
                  <Icon name='arrow-path' className='size-4' />
                  Reset
                  <Icon name='chevron-down' className='size-4' />
                </button>
                <ul
                  id={RESET_MENU_ID}
                  popover='auto'
                  className='dropdown dropdown-top menu bg-base-100 rounded-box z-10 w-60 p-2 shadow'
                  style={{ positionAnchor: '--run-reset-menu' } as CSSProperties}
                >
                  {snap.run.status === 'completed' && (
                    <li>
                      <button onClick={handleBackToStart}>Back to start</button>
                    </li>
                  )}
                  <li className={lockedCount === 0 ? 'menu-disabled' : undefined}>
                    <button disabled={lockedCount === 0} onClick={handleUnlockAllQuestions}>
                      Unlock all questions
                    </button>
                  </li>
                  <li className={answerCount === 0 ? 'menu-disabled' : undefined}>
                    <button
                      className={answerCount > 0 ? 'text-error' : undefined}
                      disabled={answerCount === 0}
                      onClick={() => handleEraseAllAnswers(answerCount)}
                    >
                      Erase all answers
                    </button>
                  </li>
                </ul>
              </div>
            )}
            {isConnected && (browsing || snap.run.status === 'in_progress') && (
              <button
                className='btn btn-neutral'
                data-shortcut='previous'
                disabled={isFirstItem}
                onClick={handlePreviousEvent}
              >
                <Icon name='chevron-left' className='size-4' />
                Previous
              </button>
            )}
            {isConnected && (browsing || snap.run.status === 'in_progress') && (
              <button
                className='btn btn-neutral'
                data-shortcut='next'
                disabled={isLastItem || (!browsing && isPrompting && !isTimeUp)}
                onClick={handleNextEvent}
              >
                Next
                <Icon name='chevron-right' className='size-4' />
              </button>
            )}

            {canControl && detached && (
              <button
                className='btn btn-primary'
                data-shortcut='show-this'
                disabled={!canShowThis}
                title={canShowThis ? undefined : 'Start the run to show it'}
                onClick={handleShowThis}
              >
                <Icon name='presentation-chart-bar' className='size-4' />
                Show this
              </button>
            )}
            {isConnected && detached && (
              <button className='btn btn-outline' data-shortcut='back-to-live' onClick={handleBackToLive}>
                Back to live
              </button>
            )}

            {canControl &&
              !detached &&
              snap.run.activeItem?.type === 'question' &&
              snap.run.activeItem.phase !== 'reading' &&
              !snap.run.activeItem.locked && (
                <button
                  className={`btn tooltip tooltip-neutral font-normal ${UNLOCKED_COLOR}`}
                  data-tip='Lock Question'
                  aria-label='Lock Question'
                  data-shortcut='lock'
                  onClick={handleLockQuestion}
                >
                  <Icon name='lock-open' variant='solid' className='size-6' />
                </button>
              )}

            {canControl &&
              !detached &&
              snap.run.activeItem?.type === 'question' &&
              snap.run.activeItem.phase !== 'reading' &&
              snap.run.activeItem.locked &&
              !isQuestionGraded(snap.run.activeItem.answers) && (
                <button
                  className={`btn tooltip tooltip-neutral font-normal ${LOCKED_COLOR}`}
                  data-tip='Unlock Question'
                  aria-label='Unlock Question'
                  data-shortcut='lock'
                  onClick={handleUnlockQuestion}
                >
                  <Icon name='lock-closed' variant='solid' className='size-6' />
                </button>
              )}

            {canControl && viewedAnsweredCount !== null && viewedAnsweredCount > 0 && (
              <button
                className='btn btn-outline tooltip tooltip-neutral font-normal border-error'
                data-tip='Clear Answers'
                aria-label='Clear Answers'
                onClick={handleClearQuestionAnswers}
              >
                <Icon name='trash' className='size-6 text-error' />
              </button>
            )}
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

          <div className='flex gap-2 items-center'>
            {canControl &&
              !detached &&
              snap.run.activeItem &&
              snap.run.activeItem.type === 'question' &&
              snap.run.activeItem.phase === 'prompt' &&
              !isQuestionGraded(snap.run.activeItem.answers) &&
              (snap.run.activeItem.endsAt !== null || snap.run.activeItem.pausedMs !== null) && (
                <button
                  className='btn btn-outline tooltip tooltip-neutral font-normal border-green-600'
                  data-tip='Remove Timer'
                  aria-label='Remove Timer'
                  onClick={handleRemoveTimer}
                >
                  <span className='text-3xl leading-none font-bold text-green-600'>∞</span>
                </button>
              )}

            {canControl &&
              !detached &&
              snap.run.activeItem &&
              snap.run.activeItem.type === 'question' &&
              snap.run.activeItem.phase === 'prompt' &&
              !isQuestionGraded(snap.run.activeItem.answers) &&
              !snap.run.activeItem.isTimeUp && (
                <button
                  className='btn btn-outline tooltip tooltip-neutral font-normal border-red-400'
                  data-tip='End Timer'
                  aria-label='End Timer'
                  onClick={valt.endTimer}
                >
                  <Icon name='clock-slash' className='size-6 text-red-400' />
                </button>
              )}

            {canControl &&
              !detached &&
              snap.run.activeItem &&
              snap.run.activeItem.type === 'question' &&
              snap.run.activeItem.phase === 'prompt' &&
              !isQuestionGraded(snap.run.activeItem.answers) && (
                <TimerControls
                  seconds={snap.run.activeItem.seconds}
                  canPause={
                    !snap.run.activeItem.isTimeUp &&
                    (snap.run.activeItem.endsAt !== null || snap.run.activeItem.pausedMs !== null)
                  }
                  paused={!!snap.run.activeItem.timerPaused}
                  onPause={valt.pauseTimer}
                  onResume={valt.resumeTimer}
                  onRestart={handleRestartTimer}
                />
              )}
            {legendButton}
          </div>
        </footer>
        {legend}
        <FloatingTip />
      </div>
    </RunValtContext.Provider>
  );
};

Run.displayName = 'Run';
