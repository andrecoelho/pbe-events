import { formatAwayClock } from '@/away';
import { eventIdFromPath } from '@/eventUrls';
import { Icon } from '@/frontend/components/Icon';
import { useEffect, useMemo } from 'react';
import { useSnapshot } from 'valtio';
import { ResultsChart, tierOf, type ResultsTier } from './ResultsChart';
import {
  byScore,
  rankTeams,
  ResultsValt,
  ResultsValtContext,
  useResultsValt,
  type ResultsSortKey,
  type TeamResult
} from './resultsValt';
import { Loading } from '@/frontend/components/Loading';
import { toast } from '@/frontend/components/Toast';
import './Results.css';

const BADGE_CLASS: Record<ResultsTier, string> = {
  first: 'badge-primary',
  second: 'badge-secondary',
  other: 'badge-neutral'
};

const compareBy: Record<ResultsSortKey, (a: TeamResult, b: TeamResult) => number> = {
  rank: byScore,
  number: (a, b) => a.number - b.number,
  name: (a, b) => a.name.localeCompare(b.name),
  language: (a, b) => a.languageName.localeCompare(b.languageName) || a.number - b.number,
  awayMs: (a, b) => b.awayMs - a.awayMs || a.number - b.number
};

const SortHeader = ({
  label,
  sortKey,
  className,
  title
}: {
  label: string;
  sortKey: ResultsSortKey;
  className?: string;
  title?: string;
}) => {
  const valt = useResultsValt();
  const snap = useSnapshot(valt.store);
  const active = snap.sortKey === sortKey;

  return (
    <th
      className={className}
      title={title}
      aria-sort={active ? (snap.sortDescending ? 'descending' : 'ascending') : undefined}
    >
      <button
        type='button'
        className='inline-flex items-center gap-1 cursor-pointer'
        onClick={() => valt.sortBy(sortKey)}
      >
        {label}
        <span className={active ? '' : 'invisible'} aria-hidden>
          {snap.sortDescending ? '▲' : '▼'}
        </span>
      </button>
    </th>
  );
};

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

  const { included, ranks } = useMemo(
    () => rankTeams(snap.teams, snap.excludedTeamIds),
    [snap.teams, snap.excludedTeamIds]
  );

  const sorted = useMemo(() => {
    const compare = compareBy[snap.sortKey];
    // By rank, the excluded teams (no rank) go last either way.
    const rankGroup = (team: TeamResult) => (snap.sortKey === 'rank' && snap.excludedTeamIds.has(team.id) ? 1 : 0);

    return snap.teams.toSorted((a, b) => rankGroup(a) - rankGroup(b) || (snap.sortDescending ? -1 : 1) * compare(a, b));
  }, [snap.teams, snap.excludedTeamIds, snap.sortKey, snap.sortDescending]);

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

      <div className='flex justify-center gap-6 mb-6 text-sm text-base-content/70'>
        <span>
          Max points <span className='font-semibold text-base-content tabular-nums'>{snap.maxPoints}</span>
        </span>
        <span>
          Highest score <span className='font-semibold text-base-content tabular-nums'>{snap.highestPoints}</span>
        </span>
      </div>

      <ResultsChart teams={included} ranks={ranks} maxPoints={snap.maxPoints} />

      <div className='mt-10 overflow-x-auto max-w-5xl mx-auto'>
        <table className='table table-md'>
          <thead>
            <tr>
              <SortHeader label='Rank' sortKey='rank' />
              <th>Include</th>
              <SortHeader label='Team' sortKey='number' />
              <SortHeader label='Name' sortKey='name' />
              <SortHeader label='Language' sortKey='language' />
              <SortHeader label='Points' sortKey='rank' className='text-right' />
              <th className='text-right' title='Points as a percentage of the max points'>
                % of Max
              </th>
              <th className='text-right' title='Points as a percentage of the highest score among included teams'>
                % of Highest
              </th>
              {snap.showAway && (
                <SortHeader
                  label='Time Away'
                  sortKey='awayMs'
                  title='Time away from the team page, beyond the grace period'
                />
              )}
            </tr>
          </thead>
          <tbody>
            {sorted.map((team) => {
              const excluded = snap.excludedTeamIds.has(team.id);

              return (
                <tr key={team.id} className={excluded ? 'text-base-content/40' : undefined}>
                  <td className='font-semibold tabular-nums'>{ranks.get(team.id) ?? '—'}</td>
                  <td>
                    <input
                      type='checkbox'
                      className='checkbox checkbox-sm results-team-checkbox'
                      aria-label={`Include ${team.name}`}
                      data-team-id={team.id}
                      checked={!excluded}
                      onChange={handleExcludeChange}
                    />
                  </td>
                  <td className='tabular-nums'>{team.number}</td>
                  <td className='font-medium'>{team.name}</td>
                  <td>{team.languageName}</td>
                  <td className='text-right tabular-nums'>
                    {team.totalPoints} <span className='text-base-content/50'>/ {snap.maxPoints}</span>
                  </td>
                  <td className='text-right tabular-nums'>{team.absPercentage.toFixed(2)}%</td>
                  <td className='text-right'>
                    {excluded ? (
                      <span className='tabular-nums'>{team.percentage.toFixed(2)}%</span>
                    ) : (
                      <span className={`badge tabular-nums ${BADGE_CLASS[tierOf(team.percentage)]}`}>
                        {team.percentage.toFixed(2)}%
                      </span>
                    )}
                  </td>
                  {snap.showAway && <td className='tabular-nums'>{formatAwayClock(team.awayMs)}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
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
