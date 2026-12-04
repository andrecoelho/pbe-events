import { FIRST_PLACE_PERCENT, placementOf, SECOND_PLACE_PERCENT, type Placement, type TeamResult } from './resultsValt';

const ROW_HEIGHT = 36;
// A bar narrower than this (percent of the plot) shows its points after it instead of inside.
const NARROW_BAR = 6;

// Over 100% is a lighter shade of the 1st place blue (--color-primary).
export const BAR_CLASS: Record<Placement, string> = {
  over: 'bg-[oklch(48%_0.139_265.2)] text-primary-content',
  first: 'bg-primary text-primary-content',
  second: 'bg-secondary text-secondary-content',
  third: 'bg-neutral text-neutral-content'
};

// Ticks in percent of the reference, every 20% (with 90%) up to the event's max points, which gets its own; a wider
// step when the reference is small, so the labels never crowd.
const ticksFor = (maxPercent: number) => {
  const step = [20, 50, 100, 200, 500, 1000].find((candidate) => maxPercent / candidate <= 10) ?? 1000;
  const ticks = new Set<number>([100]);

  for (let tick = 0; tick <= maxPercent + 1e-9; tick += step) {
    ticks.add(tick);
  }

  if (step === 20) {
    ticks.add(FIRST_PLACE_PERCENT);
  }

  const sorted = [...ticks].filter((tick) => tick <= maxPercent + 1e-9).toSorted((a, b) => a - b);

  // The event's max points get their percentage too, unless a tick is already close to it.
  if (maxPercent - sorted.at(-1)! > step * 0.4) {
    sorted.push(maxPercent);
  }

  return sorted;
};

type Props = {
  // Highest score first.
  teams: readonly TeamResult[];
  ranks: ReadonlyMap<string, number>;
  maxPoints: number;
  // The points that count as 100%.
  referencePoints: number;
  onUseAsReference: (points: number) => void;
};

// Horizontal bars of each team's points on a scale up to the event's max points, ranked. The 100% reference sets
// the placement bands (80–90% 2nd place, 90–100% 1st) and the axis labels, and each bar takes its placement's
// color; with a reference below the max points, the area past 100% is shaded and teams there get their own color.
// Clicking a team's bar makes its points the 100% reference. Rows are placed by rank and bars by width, both animated, so a live update shows teams moving rather than a
// sudden reorder. Keyed by team id, so a row keeps its element (and its transition) as it changes place.
export const ResultsChart = ({ teams, ranks, maxPoints, referencePoints, onUseAsReference }: Props) => {
  const scale = Math.max(maxPoints, 1);
  const x = (points: number) => (points / scale) * 100;
  const reference = Math.max(referencePoints, 1);
  const belowMax = referencePoints < maxPoints;
  const ticks = ticksFor((scale / reference) * 100);

  const order = new Map(teams.map((team, index) => [team.id, index]));
  // Render in a fixed order (by team number) so moving a row never reorders the DOM.
  const rows = teams.toSorted((a, b) => a.number - b.number);
  const height = teams.length * ROW_HEIGHT;
  const rowStyle = (team: TeamResult) => ({
    height: ROW_HEIGHT,
    transform: `translateY(${order.get(team.id)! * ROW_HEIGHT}px)`
  });
  const rowClass =
    'absolute inset-x-0 flex items-center motion-safe:transition-transform motion-safe:duration-700 ease-in-out';

  // The full name only when it's cut short.
  const showFullName = (e: React.MouseEvent<HTMLSpanElement>) => {
    const name = e.currentTarget;

    name.title = name.scrollWidth > name.clientWidth ? (name.textContent ?? '') : '';
  };

  return (
    <figure
      className='ResultsChart w-full max-w-4xl mx-auto'
      aria-label={`Results chart: points out of ${maxPoints}, placed by percentage of ${referencePoints} points`}
    >
      <div className='grid grid-cols-[15rem_1fr_3rem]'>
        {/* Column headings and axis labels */}
        <div className='flex items-end gap-2 pr-3 h-6 text-xs text-base-content/60'>
          <span className='w-6 shrink-0 text-right'>#</span>
          <span className='flex-1'>Team</span>
          <span className='w-8 shrink-0 text-right'>Rank</span>
        </div>
        <div className='relative h-6 text-xs text-base-content/60 tabular-nums' aria-hidden>
          {ticks.map((tick) => (
            <span
              key={tick}
              className={`absolute -translate-x-1/2 ${tick === 100 ? 'font-semibold text-base-content' : ''}`}
              style={{ left: `${x((tick / 100) * reference)}%` }}
            >
              {Math.round(tick)}%
            </span>
          ))}
        </div>
        <div />

        {/* Number, name and rank */}
        <div className='relative' style={{ height }}>
          {rows.map((team) => (
            <div key={team.id} className={`${rowClass} gap-2 pr-3`} style={rowStyle(team)}>
              <span className='w-6 shrink-0 text-right text-sm text-base-content/60 tabular-nums'>{team.number}</span>
              <span className='flex-1 min-w-0 truncate font-medium' onMouseEnter={showFullName}>
                {team.name}
              </span>
              <span className='w-8 shrink-0 text-right text-sm font-semibold tabular-nums'>{ranks.get(team.id)}</span>
            </div>
          ))}
        </div>

        {/* Plot */}
        <div className='relative' style={{ height }}>
          <div
            className='absolute inset-y-0 bg-secondary/10 border-l border-dashed border-secondary/60 motion-safe:transition-[left,width] motion-safe:duration-500'
            style={{
              left: `${x((SECOND_PLACE_PERCENT / 100) * reference)}%`,
              width: `${x(((FIRST_PLACE_PERCENT - SECOND_PLACE_PERCENT) / 100) * reference)}%`
            }}
            aria-hidden
          />
          <div
            className={`absolute inset-y-0 bg-primary/10 border-l border-dashed border-primary/60 motion-safe:transition-[left,width] motion-safe:duration-500 ${belowMax ? 'border-r' : ''}`}
            style={{
              left: `${x((FIRST_PLACE_PERCENT / 100) * reference)}%`,
              width: `${x(((100 - FIRST_PLACE_PERCENT) / 100) * reference)}%`
            }}
            aria-hidden
          />
          {belowMax && (
            <div
              className='absolute inset-y-0 right-0 bg-[oklch(48%_0.139_265.2)]/15 motion-safe:transition-[left] motion-safe:duration-500'
              style={{ left: `${x(reference)}%` }}
              aria-hidden
            />
          )}
          <div className='absolute inset-y-0 left-0 border-l border-base-content/20' aria-hidden />

          {rows.map((team) => {
            const width = x(Math.min(team.totalPoints, scale));
            const narrow = width < NARROW_BAR;

            return (
              <div key={team.id} className={rowClass} style={rowStyle(team)}>
                <button
                  type='button'
                  className={`relative shrink-0 h-6 rounded-r flex items-center ${BAR_CLASS[placementOf(team.totalPoints, reference)]} ${team.totalPoints > 0 ? 'cursor-pointer hover:brightness-110' : ''} motion-safe:transition-[width,background-color] motion-safe:duration-700 ease-in-out`}
                  style={{ width: `${width}%` }}
                  disabled={team.totalPoints === 0}
                  aria-label={`${team.name}: ${team.totalPoints} of ${maxPoints} points. Use as 100%`}
                  aria-pressed={team.totalPoints === referencePoints}
                  onClick={() => onUseAsReference(team.totalPoints)}
                >
                  {!narrow && (
                    <span className='pl-2 text-sm font-semibold tabular-nums whitespace-nowrap'>
                      {team.totalPoints}
                    </span>
                  )}
                </button>
                {narrow && (
                  <span className='ml-1 text-sm font-semibold tabular-nums' aria-hidden>
                    {team.totalPoints}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <div />
      </div>

      {/* Legend */}
      <figcaption className='mt-4 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm'>
        {belowMax && (
          <span className='flex items-center gap-2'>
            <span className={`size-3 rounded-sm ${BAR_CLASS.over}`} /> Over 100% (1st place)
          </span>
        )}
        <span className='flex items-center gap-2'>
          <span className={`size-3 rounded-sm ${BAR_CLASS.first}`} /> 1st place: {FIRST_PLACE_PERCENT}%+
        </span>
        <span className='flex items-center gap-2'>
          <span className={`size-3 rounded-sm ${BAR_CLASS.second}`} /> 2nd place: {SECOND_PLACE_PERCENT}%+
        </span>
        <span className='flex items-center gap-2'>
          <span className={`size-3 rounded-sm ${BAR_CLASS.third}`} /> 3rd place: under {SECOND_PLACE_PERCENT}%
        </span>
      </figcaption>
    </figure>
  );
};

ResultsChart.displayName = 'ResultsChart';
