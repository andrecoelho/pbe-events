import { DisconnectedByOrganizer } from '@/frontend/components/DisconnectedByOrganizer';
import { LanguageBadge } from '@/frontend/components/LanguageBadge';
import { formatAwaySeconds } from '@/away';
import '@/frontend/app/pages/questions/QuestionsTable.css';
import '@/frontend/components/GridTable.css';
import './Results.css';
import { eventIdFromPath } from '@/eventUrls';
import { Icon } from '@/frontend/components/Icon';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { AwayLogRows, DeductionCell } from './TimeAway';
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
    <div className='surface toolbar-panel flex-wrap justify-center gap-3'>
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
  // Teams whose time away is shown entry by entry (#108).
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  const toggleExpanded = (teamId: string) =>
    setExpanded((current) => {
      const next = new Set(current);

      if (!next.delete(teamId)) {
        next.add(teamId);
      }

      return next;
    });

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

  if (snap.stopped) {
    return <DisconnectedByOrganizer />;
  }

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
        <div className='surface w-fit mx-auto text-center mt-8 px-6 py-4'>
          <p className='text-lg text-base-content/60'>No results available yet</p>
        </div>
      </div>
    );
  }

  return (
    <div className='flex-1 overflow-auto p-8 pt-4'>
      {/* One column as wide as the results table: the chart and the rows above the table stretch to it, but with
          w-0 min-w-full they never widen it. */}
      <div className='grid w-fit max-w-full mx-auto'>
        <div className='surface toolbar-panel w-fit mx-auto gap-6 mb-4 text-base-content/80'>
          <span>
            Max points <span className='font-semibold text-base-content tabular-nums'>{snap.maxPoints}</span>
          </span>
          <span>
            Highest score{' '}
            <span className='font-semibold text-base-content tabular-nums'>{ranked[0]?.totalPoints ?? 0}</span>
          </span>
        </div>

        <div className='surface w-0 min-w-full p-4'>
          <ResultsChart
            teams={ranked}
            ranks={ranks}
            maxPoints={snap.maxPoints}
            tiers={snap.tiers}
            referencePoints={referencePoints}
            onUseAsReference={(points) => valt.setReference(points)}
            onTiersChange={(tiers, save) => valt.setTiers(tiers, save)}
          />
        </div>
        <div className='w-0 min-w-full mt-4 flex flex-wrap items-center justify-center gap-4'>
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

        <div className='surface toolbar-panel w-fit justify-self-end mt-4'>
          <button className='btn btn-secondary btn-sm' onClick={() => valt.downloadRawAnswersCSV()}>
            <Icon name='arrow-down-tray' className='size-4' />
            Download Raw Answers CSV
          </button>
          <button className='btn btn-primary btn-sm' onClick={() => valt.downloadResultsCSV()}>
            <Icon name='arrow-down-tray' className='size-4' />
            Download Results CSV
          </button>
        </div>

        {/* In the Questions and Grade tables' style; the Deduction cells are tinted beige as the ones to type into. */}
        <div className='surface mt-4 overflow-x-auto'>
          <table className='QuestionsTable ResultsTable table table-sm' aria-label='Team results'>
            <thead>
              <tr>
                <SortHeader label='Rank' sortKey='rank' className='col-number' />
                <SortHeader label='Team' sortKey='number' className='col-number' />
                <SortHeader label='Name' sortKey='name' />
                <SortHeader label='Language' sortKey='language' />
                <th className='text-right'>Points</th>
                {snap.showAway && (
                  <SortHeader
                    label='Time Away'
                    sortKey='awayMs'
                    className='text-right'
                    title='Time away from the team page, beyond the grace period'
                  />
                )}
                <th className='text-right' title='Points deducted by an organizer, e.g. for time away. Type to change.'>
                  Deduction
                </th>
                <SortHeader label='Final' sortKey='rank' className='text-right' title='Points minus the deduction' />
                <th className='text-right'>Max Points</th>
                <th className='text-right' title='Final points as a percentage of the max points'>
                  Max Percentage
                </th>
                <th className='text-right' title={`Place by percentage of ${referencePoints} points (100%)`}>
                  Placement
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((team) => {
                const placement = placementOf(team.totalPoints, referencePoints, snap.tiers);
                const isExpanded = expanded.has(team.id) && team.awayLog.length > 0;

                return (
                  <Fragment key={team.id}>
                    <tr>
                      <td className='col-number font-semibold tabular-nums'>{ranks.get(team.id)}</td>
                      <td className='col-number tabular-nums'>{team.number}</td>
                      <td className='font-medium'>{team.name}</td>
                      <td>
                        <LanguageBadge code={team.languageCode} color={team.languageColor} label={team.languageName} />
                      </td>
                      <td className='text-right tabular-nums'>{team.points}</td>
                      {snap.showAway && (
                        <td className='text-right tabular-nums whitespace-nowrap'>
                          {/* The time and an arrow's slot, the same on every row: times line up on the right and the
                            arrows line up after them. */}
                          {team.awayLog.length > 0 ? (
                            <button
                              type='button'
                              className='inline-flex items-center gap-1.5 cursor-pointer hover:underline'
                              aria-expanded={isExpanded}
                              aria-label={`Time away for ${team.name}: ${formatAwaySeconds(team.awayMs)}. ${isExpanded ? 'Hide' : 'Show'} details`}
                              onClick={() => toggleExpanded(team.id)}
                            >
                              {formatAwaySeconds(team.awayMs)}
                              <Icon name='chevron-down' className={`size-3 ${isExpanded ? 'rotate-180' : ''}`} />
                            </button>
                          ) : (
                            <span className='inline-flex items-center gap-1.5'>
                              {formatAwaySeconds(team.awayMs)}
                              <span className='size-3' aria-hidden />
                            </span>
                          )}
                        </td>
                      )}
                      <DeductionCell team={team} />
                      <td className='text-right tabular-nums font-semibold'>{team.totalPoints}</td>
                      <td className='text-right tabular-nums'>{snap.maxPoints}</td>
                      <td className='text-right tabular-nums'>{team.absPercentage.toFixed(2)}%</td>
                      <td className='text-right'>
                        <span className={`badge border-0 tabular-nums whitespace-nowrap ${BAR_CLASS[placement]}`}>
                          {PLACE_LABEL[placement]} · {percentOf(team.totalPoints, referencePoints).toFixed(2)}%
                        </span>
                      </td>
                    </tr>
                    {/* Rank, Team, Name, Language and Points before Time Away; five columns after it. */}
                    {isExpanded && <AwayLogRows team={team} before={5} after={5} />}
                  </Fragment>
                );
              })}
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
      <div className='Results flex-1 relative flex flex-col overflow-auto'>
        <ResultsContent />
      </div>
    </ResultsValtContext.Provider>
  );
};

Results.displayName = 'Results';
