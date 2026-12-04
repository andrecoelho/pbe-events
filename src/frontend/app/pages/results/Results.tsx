import { formatAwayClock } from '@/away';
import { eventIdFromPath } from '@/eventUrls';
import { Icon } from '@/frontend/components/Icon';
import { useEffect, useMemo, useState } from 'react';
import { useSnapshot } from 'valtio';
import { BAR_CLASS, ResultsChart } from './ResultsChart';
import { DEFAULT_TIERS, placementOf } from '@/resultsTiers';
import {
  byScore,
  percentOf,
  rankTeams,
  referencePointsOf,
  ResultsValt,
  ResultsValtContext,
  useResultsValt,
  type Placement,
  type ResultsSortKey,
  type TeamResult
} from './resultsValt';
import { Loading } from '@/frontend/components/Loading';
import { toast } from '@/frontend/components/Toast';

const PLACE_LABEL: Record<Placement, string> = { over: '1st', first: '1st', second: '2nd', third: '3rd' };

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

// The points that count as 100% for placement (#94). The official rules use the event's max points, the default.
const ReferenceControl = () => {
  const valt = useResultsValt();
  const snap = useSnapshot(valt.store);
  const referencePoints = referencePointsOf(snap);
  const isDefault =
    referencePoints >= snap.maxPoints &&
    snap.tiers.firstPlacePercent === DEFAULT_TIERS.firstPlacePercent &&
    snap.tiers.secondPlacePercent === DEFAULT_TIERS.secondPlacePercent;
  const [draft, setDraft] = useState(String(referencePoints));
  const [shown, setShown] = useState(referencePoints);

  // Follow a reference picked on the chart, or a change to the max points.
  if (shown !== referencePoints) {
    setShown(referencePoints);
    setDraft(String(referencePoints));
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.currentTarget.value;
    const points = Number(value);

    setDraft(value);

    if (value.trim() !== '' && Number.isInteger(points) && points > 0) {
      valt.setReference(Math.min(points, snap.maxPoints));
    }
  };

  return (
    <div className='flex flex-wrap items-center justify-center gap-3 text-sm'>
      <label className='flex items-center gap-2'>
        <span className='font-medium'>100% is</span>
        <input
          type='number'
          className='input input-xs w-16 tabular-nums'
          min={1}
          max={snap.maxPoints}
          step={1}
          value={draft}
          onChange={handleChange}
          onBlur={() => setDraft(String(referencePoints))}
        />
        <span>points</span>
      </label>
      {/* Always there (disabled at the defaults), so it never appears under the pointer while lowering the
          reference. */}
      <button
        type='button'
        className='btn btn-xs btn-outline'
        disabled={isDefault}
        title={`Back to the event’s ${snap.maxPoints} max points, 1st place from ${DEFAULT_TIERS.firstPlacePercent}% and 2nd from ${DEFAULT_TIERS.secondPlacePercent}%`}
        onClick={() => valt.resetTiers()}
      >
        Reset
      </button>
    </div>
  );
};

ReferenceControl.displayName = 'ReferenceControl';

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

  const referencePoints = referencePointsOf(snap);
  const { ranked, ranks } = useMemo(() => rankTeams(snap.teams), [snap.teams]);

  const sorted = useMemo(() => {
    const compare = compareBy[snap.sortKey];

    return snap.teams.toSorted((a, b) => (snap.sortDescending ? -1 : 1) * compare(a, b));
  }, [snap.teams, snap.sortKey, snap.sortDescending]);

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
      <div className='flex justify-center gap-6 mb-6 text-sm text-base-content/70'>
        <span>
          Max points <span className='font-semibold text-base-content tabular-nums'>{snap.maxPoints}</span>
        </span>
        <span>
          Highest score{' '}
          <span className='font-semibold text-base-content tabular-nums'>{ranked[0]?.totalPoints ?? 0}</span>
        </span>
      </div>

      <ResultsChart
        teams={ranked}
        ranks={ranks}
        maxPoints={snap.maxPoints}
        tiers={snap.tiers}
        referencePoints={referencePoints}
        onUseAsReference={(points) => valt.setReference(points)}
        onTiersChange={(tiers, save) => valt.setTiers(tiers, save)}
      />
      <div className='mt-6 flex flex-wrap items-center justify-center gap-4'>
        {snap.live && (
          <span className='badge badge-success badge-sm tooltip tooltip-bottom' data-tip='Updates as judges grade'>
            Live
          </span>
        )}
        <ReferenceControl />
        {snap.questionsBeingGraded > 0 && (
          <div role='status' className='alert alert-warning w-fit py-2'>
            <Icon name='exclamation-triangle' className='size-5' />
            Not final: {snap.questionsBeingGraded} {snap.questionsBeingGraded === 1 ? 'question' : 'questions'} still
            being graded
          </div>
        )}
      </div>

      <div className='mt-8 overflow-x-auto max-w-5xl mx-auto'>
        <table className='table table-md'>
          <thead>
            <tr>
              <SortHeader label='Rank' sortKey='rank' />
              <SortHeader label='Team' sortKey='number' />
              <SortHeader label='Name' sortKey='name' />
              <SortHeader label='Language' sortKey='language' />
              <SortHeader label='Points' sortKey='rank' className='text-right' />
              <th className='text-right'>Max Points</th>
              <th className='text-right' title='Points as a percentage of the max points'>
                Max Percentage
              </th>
              <th className='text-right' title={`Place by percentage of ${referencePoints} points (100%)`}>
                Placement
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
              const placement = placementOf(team.totalPoints, referencePoints, snap.tiers);

              return (
                <tr key={team.id}>
                  <td className='font-semibold tabular-nums'>{ranks.get(team.id)}</td>
                  <td className='tabular-nums'>{team.number}</td>
                  <td className='font-medium'>{team.name}</td>
                  <td>{team.languageName}</td>
                  <td className='text-right tabular-nums'>{team.totalPoints}</td>
                  <td className='text-right tabular-nums'>{snap.maxPoints}</td>
                  <td className='text-right tabular-nums'>{team.absPercentage.toFixed(2)}%</td>
                  <td className='text-right'>
                    <span className={`badge border-0 tabular-nums whitespace-nowrap ${BAR_CLASS[placement]}`}>
                      {PLACE_LABEL[placement]} · {percentOf(team.totalPoints, referencePoints).toFixed(2)}%
                    </span>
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
