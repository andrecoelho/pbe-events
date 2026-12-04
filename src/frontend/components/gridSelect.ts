// The options of a select cell in a GridTable (#101): which ones typing keeps, and in what order.

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
}

// Lower case without accents, so "ag" finds Águilas.
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const words = (text: string) =>
  fold(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

// What's typed narrows the list: options whose label starts with it come first ("t" → True/False), then those
// whose code does ("fb") or, from two letters on, any word of the label ("bl" → Fill in the blank; a single
// letter would catch every "the"). Nothing typed keeps them all.
export function filterOptions<T extends string>(options: readonly SelectOption<T>[], typed: string) {
  const wanted = fold(typed.trim());

  if (!wanted) {
    return [...options];
  }

  const rankOf = (option: SelectOption<T>) => {
    if (fold(option.label).startsWith(wanted)) {
      return 0;
    }

    if (
      fold(option.value).startsWith(wanted) ||
      (wanted.length > 1 && words(option.label).some((word) => word.startsWith(wanted)))
    ) {
      return 1;
    }

    return 2;
  };

  return options
    .map((option) => ({ option, rank: rankOf(option) }))
    .filter(({ rank }) => rank < 2)
    .toSorted((a, b) => a.rank - b.rank)
    .map(({ option }) => option);
}

// Up or down the list from `index`, wrapping around; -1 (nothing highlighted) starts at an end.
export function stepIndex(index: number, step: 1 | -1, count: number) {
  if (count === 0) {
    return -1;
  }

  if (index < 0) {
    return step === 1 ? 0 : count - 1;
  }

  return (index + step + count) % count;
}
