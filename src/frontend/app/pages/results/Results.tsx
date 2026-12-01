import { formatAwayClock } from '@/away';
import { eventIdFromPath } from '@/eventUrls';
import { Icon } from '@/frontend/components/Icon';
import { useEffect, useMemo } from 'react';
import { useSnapshot } from 'valtio';
import { ResultsValt, ResultsValtContext, useResultsValt } from './resultsValt';
import { Loading } from '@/frontend/components/Loading';
import { toast } from '@/frontend/components/Toast';
import './Results.css';

const FIRST_THRESHOLD = 90;
const SECOND_THRESHOLD = 80;

const ResultsContent = () => {
  const valt = useResultsValt();
  const snap = useSnapshot(valt.store);

  useEffect(() => {
    const url = new URL(window.location.href);
    const eventId = eventIdFromPath(url.pathname);

    if (eventId && !snap.initialized) {
      valt.init(eventId).then((result) => {
        if (!result.ok) {
          toast.show({ type: 'error', message: result.error, persist: true });
        }
      });
    }
  }, [valt, snap.initialized]);

  useEffect(() => valt.cleanup, [valt]);

  const handleExcludeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const teamId = e.currentTarget.dataset.teamId;

    if (!teamId) {
      return;
    }

    valt.excludeTeam(teamId);
  };

  if (!snap.initialized) {
    return (
      <div className='flex-1 overflow-auto p-8 pt-4 place-items-center'>
        <Loading />
      </div>
    );
  }

  if (snap.teams.length === 0) {
    return (
      <div className='flex-1 overflow-auto p-8 pt-4 place-items-center'>
        <div className='text-center mt-8'>
          <p className='text-lg text-base-content/60'>No results available yet</p>
        </div>
      </div>
    );
  }

  return (
    <div className='flex-1 overflow-auto p-8 pt-4 place-items-center'>
      {snap.questionsBeingGraded > 0 && (
        <div role='status' className='alert alert-warning alert-soft mb-4 w-fit mx-auto'>
          <Icon name='exclamation-triangle' className='size-5' />
          Not final: {snap.questionsBeingGraded} {snap.questionsBeingGraded === 1 ? 'question' : 'questions'} still
          being graded
        </div>
      )}
      {snap.live && (
        <div className='text-center mb-4'>
          <span className='badge badge-success badge-sm tooltip tooltip-bottom' data-tip='Updates as judges grade'>
            Live
          </span>
        </div>
      )}

      {/* Chart container */}
      <div className=''>
        <div className='relative'>
          {/* Horizontal reference lines */}
          <div
            className='absolute left-0 right-0 border-t-2 border-dashed border-neutral-300 pointer-events-none'
            style={{ top: '0%' }}
          >
            <span className='absolute -left-12 -top-3 text-sm text-neutral-500'>100%</span>
          </div>
          <div
            className='absolute left-0 right-0 border-t-2 border-dashed border-primary/50 pointer-events-none'
            style={{ top: `${100 - FIRST_THRESHOLD}%` }}
          >
            <span className='absolute -left-12 -top-3 text-sm text-primary'>{FIRST_THRESHOLD}%</span>
          </div>
          <div
            className='absolute left-0 right-0 border-t-2 border-dashed border-secondary/50 pointer-events-none'
            style={{ top: `${100 - SECOND_THRESHOLD}%` }}
          >
            <span className='absolute -left-12 -top-3 text-sm text-secondary'>{SECOND_THRESHOLD}%</span>
          </div>

          {/* Bar chart */}
          <div className='flex h-96 items-end gap-2'>
            {snap.teams.map((team) => {
              const height = Math.min(team.percentage, 100);
              let colorClass = 'bg-neutral';

              if (height >= FIRST_THRESHOLD) {
                colorClass = 'bg-primary';
              } else if (height >= SECOND_THRESHOLD) {
                colorClass = 'bg-secondary';
              } else {
                colorClass = 'bg-success';
              }

              return (
                <div
                  key={team.id}
                  className={`flex-1 rounded-sm ${colorClass} z-1 text-center pt-2 text-primary-content`}
                  style={{ height: `${Math.max(height, 2)}%` }}
                  title={`${team.name}: ${team.totalPoints}/${snap.maxPoints} (${height.toFixed(1)}%)`}
                >
                  {team.percentage > 0 ? `${team.percentage.toFixed(2)}%` : null}
                </div>
              );
            })}
          </div>
        </div>

        {/* Team numbers */}
        <div className='flex gap-2 mt-2'>
          {snap.teams.map((team) => (
            <div key={team.id} className='flex-1 text-xs text-center font-semibold'>
              {team.number}
            </div>
          ))}
        </div>

        {/* Legend */}
        <div className='mt-8 flex justify-center gap-6 text-sm'>
          <div className='flex items-center gap-2'>
            <div className='w-4 h-4 bg-primary rounded'></div>
            <span>≥ {FIRST_THRESHOLD}%</span>
          </div>
          <div className='flex items-center gap-2'>
            <div className='w-4 h-4 bg-secondary rounded'></div>
            <span>≥ {SECOND_THRESHOLD}%</span>
          </div>
          <div className='flex items-center gap-2'>
            <div className='w-4 h-4 bg-success rounded'></div>
            <span>&lt; {SECOND_THRESHOLD}%</span>
          </div>
        </div>

        {/* Team details table */}
        <div className='mt-8 overflow-x-auto'>
          <table className='table table-md'>
            <thead>
              <tr>
                <th>Include</th>
                <th>Team #</th>
                <th>Team Name</th>
                <th>Language</th>
                <th>Points</th>
                <th>Max Points</th>
                <th>Max Percentage</th>
                <th>Highest Points</th>
                <th>Highest Percentage</th>
                {snap.showAway && <th title='Time away from the team page, beyond the grace period'>Time Away</th>}
              </tr>
            </thead>
            <tbody>
              {snap.teams.map((team) => (
                <tr key={team.id}>
                  <td className='font-semibold'>
                    <input
                      type='checkbox'
                      className='checkbox results-team-checkbox'
                      data-team-id={team.id}
                      checked={!snap.excludedTeamIds.has(team.id)}
                      onChange={handleExcludeChange}
                    />
                  </td>
                  <td className='font-semibold'>{team.number}</td>
                  <td>{team.name}</td>
                  <td>{team.languageName}</td>
                  <td>{team.totalPoints}</td>
                  <td>{snap.maxPoints}</td>
                  <td>{team.absPercentage.toFixed(2)}%</td>
                  <td>{snap.highestPoints}</td>
                  <td>
                    <span
                      className={`badge ${
                        team.percentage >= 90
                          ? 'badge-primary'
                          : team.percentage >= 80
                            ? 'badge-secondary'
                            : 'badge-success'
                      }`}
                    >
                      {team.percentage.toFixed(2)}%
                    </span>
                  </td>
                  {snap.showAway && <td className='tabular-nums'>{formatAwayClock(team.awayMs)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

ResultsContent.displayName = 'ResultsContent';

export const Results = () => {
  const valt = useMemo(() => new ResultsValt(), []);

  return (
    <ResultsValtContext.Provider value={valt}>
      <div className='Results bg-base-100/95 flex-1 relative flex flex-col overflow-auto'>
        <ResultsContent />
        <footer className='bg-base-200 text-base-content p-4 flex flex-none justify-end gap-4 shadow-md-top'>
          <button className='btn btn-secondary' onClick={() => valt.downloadRawAnswersCSV()}>
            Download Raw Answers CSV
          </button>
          <button className='btn btn-primary' onClick={() => valt.downloadResultsCSV()}>
            Download Results CSV
          </button>
        </footer>
      </div>
    </ResultsValtContext.Provider>
  );
};

Results.displayName = 'Results';
