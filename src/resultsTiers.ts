// PBE places teams by their percentage of a reference score that counts as 100%: by default 90% or more is 1st
// place, 80% or more 2nd, the rest 3rd. The official rules use the event's max points; organizers may pick a lower
// reference (often a team's score) to be generous, and then a team can be over 100% (still 1st place). The
// organizers can move the cutoffs too (#114). Saved with the event (events.results_reference,
// first_place_percent, second_place_percent), shared by the Results page and the server.
export type ResultsTiers = {
  // The points that count as 100%; null is the event's max points (the official rule).
  reference: number | null;
  // Whole percent of the reference: 1 ≤ 2nd place < 1st place ≤ 99.
  firstPlacePercent: number;
  secondPlacePercent: number;
};

export type Placement = 'over' | 'first' | 'second' | 'third';

export const DEFAULT_TIERS: ResultsTiers = { reference: null, firstPlacePercent: 90, secondPlacePercent: 80 };

export const MIN_CUTOFF = 1;
export const MAX_CUTOFF = 99;

export const validTiers = ({ reference, firstPlacePercent, secondPlacePercent }: ResultsTiers) =>
  (reference === null || (Number.isInteger(reference) && reference > 0)) &&
  Number.isInteger(firstPlacePercent) &&
  Number.isInteger(secondPlacePercent) &&
  secondPlacePercent >= MIN_CUTOFF &&
  secondPlacePercent < firstPlacePercent &&
  firstPlacePercent <= MAX_CUTOFF;

// Moves one cutoff to a whole percent, kept between its neighbours (at least 1% apart).
export const withCutoff = (tiers: ResultsTiers, which: 'first' | 'second', percent: number): ResultsTiers => {
  const rounded = Math.round(percent);

  return which === 'first'
    ? { ...tiers, firstPlacePercent: Math.min(Math.max(rounded, tiers.secondPlacePercent + 1), MAX_CUTOFF) }
    : { ...tiers, secondPlacePercent: Math.min(Math.max(rounded, MIN_CUTOFF), tiers.firstPlacePercent - 1) };
};

// The points that count as 100%: the chosen reference, never above the event's max points.
export const referencePointsOf = (reference: number | null, maxPoints: number) =>
  reference !== null && reference < maxPoints ? reference : maxPoints;

// Compared in whole numbers, so 9 of 10 is exactly 90%.
export const placementOf = (points: number, referencePoints: number, tiers: ResultsTiers): Placement =>
  points > referencePoints
    ? 'over'
    : points * 100 >= referencePoints * tiers.firstPlacePercent
      ? 'first'
      : points * 100 >= referencePoints * tiers.secondPlacePercent
        ? 'second'
        : 'third';
