// Tag colors (#116): each tag gets a color from a fixed palette, picked from its name (ignoring case), so a tag looks
// the same everywhere without storing anything. Among a set of tags (a user's events), a tag whose color an earlier
// tag (alphabetically) already has moves to the next free one, so tags seen together stay apart while the palette
// lasts. Written out in full so Tailwind sees the classes.

export interface TagColor {
  // Fill and text, for the pill.
  pill: string;
}

// The theme's colors (src/frontend/base.css: primary navy, accent gold, success green, secondary red, info blue,
// neutral slate) and three hues between them (plum, teal, rust), solid, with white text (dark on gold) at WCAG AA.
// Ordered so neighbours differ (a collision moves to the next one).
export const TAG_COLORS: readonly TagColor[] = [
  { pill: 'bg-primary text-white' }, // navy (primary)
  { pill: 'bg-accent text-[#1c1300]' }, // gold (accent)
  { pill: 'bg-[oklch(45%_0.1_140)] text-white' }, // green (success)
  { pill: 'bg-[#b40c08] text-white' }, // red (secondary, darker for white text)
  { pill: 'bg-[oklch(45%_0.11_235)] text-white' }, // blue (info)
  { pill: 'bg-[oklch(42%_0.12_330)] text-white' }, // plum
  { pill: 'bg-[oklch(43%_0.07_195)] text-white' }, // teal
  { pill: 'bg-[oklch(47%_0.12_45)] text-white' }, // rust
  { pill: 'bg-[oklch(40%_0.02_258)] text-white' } // slate (neutral)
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
