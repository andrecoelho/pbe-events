import { placementOf, withCutoff, type Placement, type ResultsTiers } from '@/resultsTiers';
import { useRef, useState } from 'react';
import type { TeamResult } from './resultsValt';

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

// Bands and cutoff handles glide to a new place slowly enough to follow (#114), but not while being dragged.
const SLIDE = 'motion-safe:transition-[left,width] motion-safe:duration-1000 ease-in-out';

// Ticks in percent of the reference, every 20% up to the event's max points, which gets its own; a wider step when
// the reference is small, so the labels never crowd. The cutoffs are labeled on their handles.
const ticksFor = (maxPercent: number) => {
  const step = [20, 50, 100, 200, 500, 1000].find((candidate) => maxPercent / candidate <= 10) ?? 1000;
  const ticks = new Set<number>([100]);

  for (let tick = 0; tick <= maxPercent + 1e-9; tick += step) {
    ticks.add(tick);
  }

  const sorted = [...ticks].filter((tick) => tick <= maxPercent + 1e-9).toSorted((a, b) => a - b);

  // The event's max points get their percentage too, unless a tick is already close to it.
  if (maxPercent - sorted.at(-1)! > step * 0.4) {
    sorted.push(maxPercent);
  }

  return sorted;
};

type Drag =
  | { kind: 'first' | 'second'; pointerId: number; moved: boolean; tiers: ResultsTiers }
  | {
      kind: 'band';
      pointerId: number;
      moved: boolean;
      tiers: ResultsTiers;
      startPoints: number;
      startReference: number;
    };

type Props = {
  // Highest score first.
  teams: readonly TeamResult[];
  ranks: ReadonlyMap<string, number>;
  maxPoints: number;
  tiers: ResultsTiers;
  // The points that count as 100%.
  referencePoints: number;
  onUseAsReference: (points: number) => void;
  // Moving a cutoff or a band (#114); save is false while a drag is still going. Without it (a projected view,
  // #111) the chart has no handles.
  onTiersChange?: (tiers: ResultsTiers, save: boolean) => void;
};

// Horizontal bars of each team's points on a scale up to the event's max points, ranked. The 100% reference sets
// the placement bands (2nd place from its cutoff to the 1st place one, 1st from there to 100%) and the axis labels,
// and each bar takes its placement's color; with a reference below the max points, the area past 100% is shaded and
// teams there get their own color. Clicking a team's bar makes its points the 100% reference; dragging a cutoff's
// handle moves that cutoff, and dragging a band moves the reference (both by keyboard too, as sliders). Rows are
// placed by rank and bars by width, both animated, so a live update shows teams moving rather than a sudden
// reorder. Keyed by team id, so a row keeps its element (and its transition) as it changes place.
export const ResultsChart = ({
  teams,
  ranks,
  maxPoints,
  tiers,
  referencePoints,
  onUseAsReference,
  onTiersChange
}: Props) => {
  const plotRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);

  const scale = Math.max(maxPoints, 1);
  const x = (points: number) => (points / scale) * 100;
  const reference = Math.max(referencePoints, 1);
  const belowMax = referencePoints < maxPoints;
  const ticks = ticksFor((scale / reference) * 100);
  const atPercent = (percent: number) => `${x((percent / 100) * reference)}%`;
  const slide = dragging ? '' : SLIDE;

  const order = new Map(teams.map((team, index) => [team.id, index]));
  // Render in a fixed order (by team number) so moving a row never reorders the DOM.
  const rows = teams.toSorted((a, b) => a.number - b.number);
  const height = teams.length * ROW_HEIGHT;
  const rowStyle = (team: TeamResult) => ({
    height: ROW_HEIGHT,
    transform: `translateY(${order.get(team.id)! * ROW_HEIGHT}px)`
  });
  // The rows let the bands under them take a drag; only the bars take clicks.
  const rowClass =
    'absolute inset-x-0 flex items-center motion-safe:transition-transform motion-safe:duration-700 ease-in-out';

  // The full name only when it's cut short.
  const showFullName = (e: React.MouseEvent<HTMLSpanElement>) => {
    const name = e.currentTarget;

    name.title = name.scrollWidth > name.clientWidth ? (name.textContent ?? '') : '';
  };

  // The points under the pointer, on the chart's scale.
  const pointsAt = (clientX: number) => {
    const rect = plotRef.current!.getBoundingClientRect();

    return ((clientX - rect.left) / rect.width) * scale;
  };

  const withReference = (points: number): ResultsTiers => {
    const rounded = Math.min(Math.max(Math.round(points), 1), maxPoints);

    return { ...tiers, reference: rounded >= maxPoints ? null : rounded };
  };

  const startDrag = (e: React.PointerEvent<HTMLElement>, kind: Drag['kind']) => {
    if (!onTiersChange || e.button !== 0) {
      return;
    }

    e.preventDefault();
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current =
      kind === 'band'
        ? {
            kind,
            pointerId: e.pointerId,
            moved: false,
            tiers,
            startPoints: Math.max(pointsAt(e.clientX), 1e-6),
            startReference: reference
          }
        : { kind, pointerId: e.pointerId, moved: false, tiers };
    setDragging(true);
  };

  const moveDrag = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;

    if (!drag || drag.pointerId !== e.pointerId || !onTiersChange) {
      return;
    }

    const points = pointsAt(e.clientX);
    // A band keeps the spot under the pointer: the reference scales with the pointer's distance from 0.
    const next =
      drag.kind === 'band'
        ? withReference((drag.startReference * Math.max(points, 0)) / drag.startPoints)
        : withCutoff(drag.tiers, drag.kind, (points / reference) * 100);

    drag.moved = true;
    drag.tiers = next;
    onTiersChange(next, false);
  };

  const endDrag = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;

    if (!drag || drag.pointerId !== e.pointerId) {
      return;
    }

    dragRef.current = null;
    setDragging(false);

    if (drag.moved) {
      onTiersChange?.(drag.tiers, true);
    }
  };

  // Arrow keys move a cutoff by 1%, or the reference by 1 point; Page Up/Down by 5.
  const handleKey = (e: React.KeyboardEvent<HTMLElement>, kind: Drag['kind']) => {
    const steps: Record<string, number> = {
      ArrowRight: 1,
      ArrowUp: 1,
      ArrowLeft: -1,
      ArrowDown: -1,
      PageUp: 5,
      PageDown: -5
    };
    const step = steps[e.key];

    if (step === undefined || !onTiersChange) {
      return;
    }

    e.preventDefault();
    onTiersChange(
      kind === 'band'
        ? withReference(referencePoints + step)
        : withCutoff(tiers, kind, (kind === 'first' ? tiers.firstPlacePercent : tiers.secondPlacePercent) + step),
      true
    );
  };

  const dragProps = (kind: Drag['kind']) =>
    onTiersChange
      ? {
          role: 'slider',
          tabIndex: 0,
          onPointerDown: (e: React.PointerEvent<HTMLElement>) => startDrag(e, kind),
          onPointerMove: moveDrag,
          onPointerUp: endDrag,
          onPointerCancel: endDrag,
          onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => handleKey(e, kind)
        }
      : { 'aria-hidden': true };

  const bandSlider = (place: string) =>
    onTiersChange && {
      'aria-label': `Move the ${place} place band (the 100% reference)`,
      'aria-valuemin': 1,
      'aria-valuemax': maxPoints,
      'aria-valuenow': referencePoints,
      'aria-valuetext': `100% is ${referencePoints} points`
    };

  const handles = onTiersChange
    ? ([
        { kind: 'second', percent: tiers.secondPlacePercent, label: '2nd', color: BAR_CLASS.second },
        { kind: 'first', percent: tiers.firstPlacePercent, label: '1st', color: BAR_CLASS.first }
      ] as const)
    : [];

  const bandClass = `absolute inset-y-0 border-l border-dashed ${slide} ${onTiersChange ? 'cursor-grab active:cursor-grabbing touch-none focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-base-content' : ''}`;

  return (
    <figure
      className='ResultsChart w-full max-w-5xl mx-auto'
      aria-label={`Results chart: points out of ${maxPoints}, placed by percentage of ${referencePoints} points`}
    >
      <div className='grid grid-cols-[20rem_1fr_3rem]'>
        {/* Column headings and axis labels */}
        <div className='flex items-end gap-2 pr-3 h-6 text-xs text-base-content/70'>
          <span className='w-6 shrink-0 text-right'>#</span>
          <span className='flex-1'>Team</span>
          <span className='w-8 shrink-0 text-right'>Rank</span>
        </div>
        <div className='relative h-6 text-xs text-base-content/70 tabular-nums' aria-hidden>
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

        {/* The cutoffs' handles: 2nd place's sits left of its line and 1st place's right of it, so they never
            cover each other. */}
        {onTiersChange && (
          <>
            <div />
            <div className='relative h-6 mt-1'>
              {handles.map(({ kind, percent, label, color }) => (
                <div
                  key={kind}
                  className={`absolute top-0 h-6 flex items-center gap-1 px-1.5 text-xs font-semibold tabular-nums whitespace-nowrap cursor-ew-resize touch-none select-none shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-base-content ${color} ${kind === 'second' ? '-translate-x-full rounded-l' : 'rounded-r'} ${slide}`}
                  style={{ left: atPercent(percent) }}
                  aria-label={`${label} place cutoff`}
                  aria-valuemin={kind === 'second' ? 1 : tiers.secondPlacePercent + 1}
                  aria-valuemax={kind === 'second' ? tiers.firstPlacePercent - 1 : 99}
                  aria-valuenow={percent}
                  aria-valuetext={`${label} place from ${percent}%`}
                  title={`Drag to move the ${label} place cutoff`}
                  {...dragProps(kind)}
                >
                  {kind === 'first' && <span aria-hidden>⋮</span>}
                  {percent}%{kind === 'second' && <span aria-hidden>⋮</span>}
                </div>
              ))}
            </div>
            <div />
          </>
        )}

        {/* Number, name and rank */}
        <div className='relative' style={{ height }}>
          {rows.map((team) => (
            <div key={team.id} className={`${rowClass} gap-2 pr-3`} style={rowStyle(team)}>
              <span className='w-6 shrink-0 text-right text-sm text-base-content/70 tabular-nums'>{team.number}</span>
              <span className='flex-1 min-w-0 truncate font-medium' onMouseEnter={showFullName}>
                {team.name}
              </span>
              <span className='w-8 shrink-0 text-right text-sm font-semibold tabular-nums'>{ranks.get(team.id)}</span>
            </div>
          ))}
        </div>

        {/* Plot */}
        <div ref={plotRef} className='relative' style={{ height }}>
          <div
            className={`${bandClass} bg-secondary/10 border-secondary/60`}
            style={{
              left: atPercent(tiers.secondPlacePercent),
              width: `${x(((tiers.firstPlacePercent - tiers.secondPlacePercent) / 100) * reference)}%`
            }}
            title={onTiersChange ? 'Drag to move the 100% reference' : undefined}
            {...bandSlider('2nd')}
            {...dragProps('band')}
          />
          <div
            className={`${bandClass} bg-primary/10 border-primary/60 ${belowMax ? 'border-r' : ''}`}
            style={{
              left: atPercent(tiers.firstPlacePercent),
              width: `${x(((100 - tiers.firstPlacePercent) / 100) * reference)}%`
            }}
            title={onTiersChange ? 'Drag to move the 100% reference' : undefined}
            {...bandSlider('1st')}
            {...dragProps('band')}
          />
          {belowMax && (
            <div
              className={`absolute inset-y-0 right-0 bg-[oklch(48%_0.139_265.2)]/15 ${dragging ? '' : 'motion-safe:transition-[left] motion-safe:duration-1000 ease-in-out'}`}
              style={{ left: `${x(reference)}%` }}
              aria-hidden
            />
          )}
          <div className='absolute inset-y-0 left-0 border-l border-base-content/20' aria-hidden />

          {rows.map((team) => {
            const width = x(Math.min(team.totalPoints, scale));
            const narrow = width < NARROW_BAR;

            return (
              <div key={team.id} className={`${rowClass} pointer-events-none`} style={rowStyle(team)}>
                <button
                  type='button'
                  className={`pointer-events-auto relative shrink-0 h-6 rounded-r flex items-center ${BAR_CLASS[placementOf(team.totalPoints, reference, tiers)]} ${team.totalPoints > 0 ? 'cursor-pointer hover:brightness-110' : ''} motion-safe:transition-[width,background-color] motion-safe:duration-700 ease-in-out`}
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
          <span className={`size-3 rounded-sm ${BAR_CLASS.first}`} /> 1st place: {tiers.firstPlacePercent}%+
        </span>
        <span className='flex items-center gap-2'>
          <span className={`size-3 rounded-sm ${BAR_CLASS.second}`} /> 2nd place: {tiers.secondPlacePercent}%+
        </span>
        <span className='flex items-center gap-2'>
          <span className={`size-3 rounded-sm ${BAR_CLASS.third}`} /> 3rd place: under {tiers.secondPlacePercent}%
        </span>
      </figcaption>
    </figure>
  );
};

ResultsChart.displayName = 'ResultsChart';
