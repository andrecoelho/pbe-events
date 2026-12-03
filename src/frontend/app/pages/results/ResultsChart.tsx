import type { TeamResult } from './resultsValt';

export const FIRST_THRESHOLD = 90;
export const SECOND_THRESHOLD = 80;

const ROW_HEIGHT = 36;
const TICKS = [0, 20, 40, 60, SECOND_THRESHOLD, FIRST_THRESHOLD, 100];

export type ResultsTier = 'first' | 'second' | 'other';

export const tierOf = (percentage: number): ResultsTier =>
  percentage >= FIRST_THRESHOLD ? 'first' : percentage >= SECOND_THRESHOLD ? 'second' : 'other';

const BAR_CLASS: Record<ResultsTier, string> = { first: 'bg-primary', second: 'bg-secondary', other: 'bg-neutral' };

type Props = {
  // The included teams, highest score first.
  teams: readonly TeamResult[];
  ranks: ReadonlyMap<string, number>;
  maxPoints: number;
};

// Ranked horizontal bars of each team's percentage of the highest score, with the 80% and 90% tiers as bands.
// Rows are placed by rank and bars by width, both animated, so a live update shows teams moving rather than
// a sudden reorder. Keyed by team id, so a row keeps its element (and its transition) as it changes place.
export const ResultsChart = ({ teams, ranks, maxPoints }: Props) => {
  const order = new Map(teams.map((team, index) => [team.id, index]));
  // Render in a fixed order (by team number) so moving a row never reorders the DOM.
  const rows = teams.toSorted((a, b) => a.number - b.number);

  return (
    <figure
      className='ResultsChart w-full max-w-4xl mx-auto'
      aria-label='Results chart: percentage of the highest score'
    >
      <div className='grid grid-cols-[14rem_1fr_4rem]'>
        {/* Axis labels */}
        <div />
        <div className='relative h-6 text-xs text-base-content/60 tabular-nums' aria-hidden>
          {TICKS.map((tick) => (
            <span key={tick} className='absolute -translate-x-1/2' style={{ left: `${tick}%` }}>
              {tick}%
            </span>
          ))}
        </div>
        <div />

        {/* Names */}
        <div className='relative' style={{ height: teams.length * ROW_HEIGHT }}>
          {rows.map((team) => (
            <div
              key={team.id}
              className='absolute inset-x-0 flex items-center gap-2 pr-3 motion-safe:transition-transform motion-safe:duration-700 ease-in-out'
              style={{ height: ROW_HEIGHT, transform: `translateY(${order.get(team.id)! * ROW_HEIGHT}px)` }}
            >
              <span className='w-7 text-right text-sm text-base-content/60 tabular-nums'>{ranks.get(team.id)}</span>
              <span className='truncate font-medium' title={team.name}>
                {team.name}
              </span>
              <span className='ml-auto text-xs text-base-content/60 tabular-nums'>#{team.number}</span>
            </div>
          ))}
        </div>

        {/* Plot */}
        <div className='relative' style={{ height: teams.length * ROW_HEIGHT }}>
          <div
            className='absolute inset-y-0 bg-secondary/10 border-l border-dashed border-secondary/60'
            style={{ left: `${SECOND_THRESHOLD}%`, width: `${FIRST_THRESHOLD - SECOND_THRESHOLD}%` }}
            aria-hidden
          />
          <div
            className='absolute inset-y-0 right-0 bg-primary/10 border-l border-dashed border-primary/60'
            style={{ left: `${FIRST_THRESHOLD}%` }}
            aria-hidden
          />
          <div className='absolute inset-y-0 left-0 border-l border-base-content/20' aria-hidden />

          {rows.map((team) => {
            const percentage = Math.min(team.percentage, 100);

            return (
              <div
                key={team.id}
                className='absolute inset-x-0 flex items-center motion-safe:transition-transform motion-safe:duration-700 ease-in-out'
                style={{ height: ROW_HEIGHT, transform: `translateY(${order.get(team.id)! * ROW_HEIGHT}px)` }}
              >
                <div
                  className={`tooltip tooltip-top relative h-6 rounded-r ${BAR_CLASS[tierOf(percentage)]} motion-safe:transition-[width,background-color] motion-safe:duration-700 ease-in-out`}
                  style={{ width: `${percentage}%` }}
                  data-tip={`${team.name}: ${team.totalPoints} of ${maxPoints} points`}
                  role='img'
                  aria-label={`${team.name}: ${percentage.toFixed(1)}% of the highest score, ${team.totalPoints} of ${maxPoints} points`}
                >
                  <span className='absolute left-full ml-2 top-1/2 -translate-y-1/2 text-sm font-semibold tabular-nums whitespace-nowrap'>
                    {percentage.toFixed(1)}%
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        <div />
      </div>

      {/* Legend */}
      <figcaption className='mt-4 flex justify-center gap-6 text-sm'>
        <span className='flex items-center gap-2'>
          <span className='size-3 rounded-sm bg-primary' /> ≥ {FIRST_THRESHOLD}%
        </span>
        <span className='flex items-center gap-2'>
          <span className='size-3 rounded-sm bg-secondary' /> ≥ {SECOND_THRESHOLD}%
        </span>
        <span className='flex items-center gap-2'>
          <span className='size-3 rounded-sm bg-neutral' /> &lt; {SECOND_THRESHOLD}%
        </span>
        <span className='text-base-content/60'>Percentage of the highest score</span>
      </figcaption>
    </figure>
  );
};

ResultsChart.displayName = 'ResultsChart';
