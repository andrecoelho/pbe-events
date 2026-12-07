// Each language's color (#8), picked on the Languages page and shown wherever a language code is (the Grade,
// Questions and Teams pages). A new language gets the one of these that looks most different from those in use. They're far apart
// apart (no two closer than about 0.09 in colorDistance), and each is deep enough for white text at WCAG AA (4.5:1).
export const LANGUAGE_COLORS = [
  '#2563eb', // blue
  '#c2410c', // orange
  '#15803d', // green
  '#7c3aed', // violet
  '#db2777', // pink
  '#a16207', // mustard
  '#0369a1', // sky
  '#a21caf', // fuchsia
  '#78350f', // brown
  '#57534e' // stone
] as const;

// How far apart two colors look: the distance between them in OKLab, a color space built so that equal distances look
// equally different. 0 is the same color; the palette's closest pair (orange and red) is about 0.09 apart.
export function colorDistance(a: string, b: string): number {
  const [x, y] = [oklab(a), oklab(b)];

  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

function oklab(color: string): [number, number, number] {
  const [r, g, b] = [0, 1, 2].map(linear) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ];

  function linear(i: number) {
    const value = parseInt(color.slice(1 + i * 2, 3 + i * 2), 16) / 255;

    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }
}

// The color for a new language, given the colors the event's languages already have (picked from the palette or by
// hand): the palette color that looks most different from all of them, i.e. whose nearest color in use is farthest
// away. Ties go to the earlier one. From scratch: blue, orange, green, fuchsia, stone, pink, violet, sky, brown, mustard.
export function nextLanguageColor(used: readonly string[]): string {
  if (used.length === 0) {
    return LANGUAGE_COLORS[0];
  }

  const nearest = (color: string) => Math.min(...used.map((other) => colorDistance(color, other)));

  return LANGUAGE_COLORS.reduce((best, color) => (nearest(color) > nearest(best) + 1e-9 ? color : best));
}

// `#rgb` or `#rrggbb` (the `#` optional, any case) as `#rrggbb` in lower case; null if it isn't one.
export function parseColor(text: string): string | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim());

  if (!match) {
    return null;
  }

  const hex = match[1]!.toLowerCase();

  return `#${hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex}`;
}

function luminance(color: string): number {
  const channel = (i: number) => {
    const value = parseInt(color.slice(1 + i * 2, 3 + i * 2), 16) / 255;

    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };

  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

// How readable text is on a background, by APCA (the contrast method drafted for WCAG 3): the size of its Lc
// score, 0 to about 106. Unlike WCAG 2's ratio, it doesn't overrate black on saturated mid-tones (a medium blue,
// orange or green), where most people read white more easily.
export function apcaContrast(text: string, background: string): number {
  const screenY = (color: string) => {
    const [r, g, b] = [0, 1, 2].map((i) => (parseInt(color.slice(1 + i * 2, 3 + i * 2), 16) / 255) ** 2.4) as [
      number,
      number,
      number
    ];
    const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;

    return y > 0.022 ? y : y + (0.022 - y) ** 1.414;
  };
  const [t, b] = [screenY(text), screenY(background)];

  if (b > t) {
    const c = (b ** 0.56 - t ** 0.57) * 1.14;

    return c < 0.1 ? 0 : (c - 0.027) * 100;
  }

  const c = (b ** 0.65 - t ** 0.62) * 1.14;

  return c > -0.1 ? 0 : -(c + 0.027) * 100;
}

// Black or white text on a language's color (a `#rrggbb`), whichever APCA finds more readable. The colors are the
// organizers' choice; this picks the better text for each. The palette's own colors all get white at WCAG AA.
export function textColorOn(color: string): '#000000' | '#ffffff' {
  return apcaContrast('#ffffff', color) >= apcaContrast('#000000', color) ? '#ffffff' : '#000000';
}

// WCAG 2's contrast ratio, 1 to 21.
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m) as [number, number];

  return (x + 0.05) / (y + 0.05);
}
