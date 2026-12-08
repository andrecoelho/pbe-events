// Tag colors (#116): each tag gets a color from a fixed palette, picked from its name (ignoring case), so a tag looks
// the same everywhere without storing anything. Among a set of tags (a user's events), a tag whose color an earlier
// tag (alphabetically) already has moves to the next free one, so tags seen together stay apart while the palette
// lasts. Each entry is a pale fill with a dark text on it (WCAG AA) and a stronger border for a selected tag, written
// out in full so Tailwind sees the classes.

export interface TagColor {
  // Fill and text, for the pill.
  pill: string;
  // The border that marks a selected pill.
  ring: string;
}

// Hues far apart from each other, in an order where neighbours differ too (a collision moves to the next one).
export const TAG_COLORS: readonly TagColor[] = [
  { pill: 'bg-sky-100 text-sky-900', ring: 'border-sky-700' },
  { pill: 'bg-amber-100 text-amber-900', ring: 'border-amber-700' },
  { pill: 'bg-violet-100 text-violet-900', ring: 'border-violet-700' },
  { pill: 'bg-emerald-100 text-emerald-900', ring: 'border-emerald-700' },
  { pill: 'bg-rose-100 text-rose-900', ring: 'border-rose-700' },
  { pill: 'bg-cyan-100 text-cyan-900', ring: 'border-cyan-700' },
  { pill: 'bg-fuchsia-100 text-fuchsia-900', ring: 'border-fuchsia-700' },
  { pill: 'bg-lime-100 text-lime-900', ring: 'border-lime-700' },
  { pill: 'bg-stone-200 text-stone-900', ring: 'border-stone-700' }
];

const key = (tag: string) => tag.trim().toLocaleLowerCase();

// FNV-1a over the lower-cased name: stable across browsers and sessions.
export function tagColorIndex(tag: string) {
  let hash = 0x811c9dc5;

  for (const char of key(tag)) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }

  return hash % TAG_COLORS.length;
}

// The colors of a set of tags, as a lookup. A tag outside the set gets its own color from its name.
export function tagColors(tags: readonly string[]): (tag: string) => TagColor {
  const sorted = [...new Set(tags.map(key))].sort();
  const indexes = new Map<string, number>();
  const used = new Set<number>();

  for (const tag of sorted) {
    let index = tagColorIndex(tag);

    for (let step = 0; step < TAG_COLORS.length && used.has(index); step++) {
      index = (index + 1) % TAG_COLORS.length;
    }

    // With more tags than colors, the rest share their own color.
    if (used.has(index)) {
      index = tagColorIndex(tag);
    }

    used.add(index);
    indexes.set(tag, index);
  }

  return (tag) => TAG_COLORS[indexes.get(key(tag)) ?? tagColorIndex(tag)]!;
}
