// Tag colors (#116): each tag gets a color from a fixed palette, picked from its name (ignoring case), so a tag looks
// the same everywhere without storing anything. Among a set of tags (a user's events), taken alphabetically, a tag
// whose color an earlier tag already has moves on to the next free one that isn't close in hue to the tag before it,
// so tags seen together stay apart. Past 30 tags, colors repeat as little as possible. Written out in full so Tailwind
// sees the classes.

export interface TagColor {
  // Fill and text, for the pill.
  pill: string;
  // Its hue in degrees, to keep neighbours apart.
  hue: number;
}

// 30 colors (OKLCH, inside sRGB): 16 strong ones with white text (lightness 53-56%, skipping the olive hues), and 14
// light ones with dark text of their own hue. Every pair is at least 4.8:1 (WCAG AA). Interleaved so neighbours in
// the list differ (a collision moves to the next one).
export const TAG_COLORS: readonly TagColor[] = [
  { pill: 'bg-[oklch(54%_0.135_125)] text-white', hue: 125 },
  { pill: 'bg-[oklch(82%_0.095_293)] text-[oklch(30%_0.08_293)]', hue: 293 },
  { pill: 'bg-[oklch(53%_0.17_144)] text-white', hue: 144 },
  { pill: 'bg-[oklch(82%_0.14_319)] text-[oklch(30%_0.08_319)]', hue: 319 },
  { pill: 'bg-[oklch(53%_0.11_163)] text-white', hue: 163 },
  { pill: 'bg-[oklch(82%_0.125_344)] text-[oklch(30%_0.08_344)]', hue: 344 },
  { pill: 'bg-[oklch(54%_0.095_182)] text-white', hue: 182 },
  { pill: 'bg-[oklch(82%_0.1_10)] text-[oklch(30%_0.08_10)]', hue: 10 },
  { pill: 'bg-[oklch(54%_0.09_201)] text-white', hue: 201 },
  { pill: 'bg-[oklch(82%_0.1_36)] text-[oklch(30%_0.08_36)]', hue: 36 },
  { pill: 'bg-[oklch(54%_0.095_220)] text-white', hue: 220 },
  { pill: 'bg-[oklch(82%_0.125_61)] text-[oklch(30%_0.065_61)]', hue: 61 },
  { pill: 'bg-[oklch(54%_0.12_239)] text-white', hue: 239 },
  { pill: 'bg-[oklch(82%_0.14_87)] text-[oklch(30%_0.06_87)]', hue: 87 },
  { pill: 'bg-[oklch(55%_0.17_258)] text-white', hue: 258 },
  { pill: 'bg-[oklch(82%_0.14_113)] text-[oklch(30%_0.065_113)]', hue: 113 },
  { pill: 'bg-[oklch(56%_0.17_278)] text-white', hue: 278 },
  { pill: 'bg-[oklch(82%_0.14_139)] text-[oklch(30%_0.08_139)]', hue: 139 },
  { pill: 'bg-[oklch(56%_0.17_297)] text-white', hue: 297 },
  { pill: 'bg-[oklch(82%_0.14_164)] text-[oklch(30%_0.06_164)]', hue: 164 },
  { pill: 'bg-[oklch(56%_0.17_316)] text-white', hue: 316 },
  { pill: 'bg-[oklch(82%_0.14_190)] text-[oklch(30%_0.05_190)]', hue: 190 },
  { pill: 'bg-[oklch(56%_0.17_335)] text-white', hue: 335 },
  { pill: 'bg-[oklch(82%_0.14_216)] text-[oklch(30%_0.05_216)]', hue: 216 },
  { pill: 'bg-[oklch(56%_0.17_354)] text-white', hue: 354 },
  { pill: 'bg-[oklch(82%_0.095_241)] text-[oklch(30%_0.065_241)]', hue: 241 },
  { pill: 'bg-[oklch(56%_0.17_13)] text-white', hue: 13 },
  { pill: 'bg-[oklch(82%_0.085_267)] text-[oklch(30%_0.08_267)]', hue: 267 },
  { pill: 'bg-[oklch(56%_0.17_32)] text-white', hue: 32 },
  { pill: 'bg-[oklch(56%_0.145_51)] text-white', hue: 51 }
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

// Hues closer than this look alike side by side.
const CLOSE_HUE = 30;

function closeInHue(a: number, b: number) {
  const diff = Math.abs(TAG_COLORS[a]!.hue - TAG_COLORS[b]!.hue) % 360;

  return Math.min(diff, 360 - diff) < CLOSE_HUE;
}

// The colors of a set of tags, as a lookup. A tag outside the set gets its own color from its name.
export function tagColors(tags: readonly string[]): (tag: string) => TagColor {
  const sorted = [...new Set(tags.map(key))].sort();
  const indexes = new Map<string, number>();
  const uses = TAG_COLORS.map(() => 0);
  let previous: number | undefined;

  for (const tag of sorted) {
    const start = tagColorIndex(tag);
    let best: number | undefined;
    let bestScore = Infinity;

    // The least-used color, then one not close in hue to the tag before, then the nearest after its own.
    for (let step = 0; step < TAG_COLORS.length; step++) {
      const index = (start + step) % TAG_COLORS.length;
      const score = uses[index]! * 2 + (previous !== undefined && closeInHue(index, previous) ? 1 : 0);

      if (score < bestScore) {
        best = index;
        bestScore = score;
      }
    }

    uses[best!]!++;
    indexes.set(tag, best!);
    previous = best;
  }

  return (tag) => TAG_COLORS[indexes.get(key(tag)) ?? tagColorIndex(tag)]!;
}
