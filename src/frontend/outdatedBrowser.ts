// Whether this browser is below Tailwind CSS 4's floor, for the out-of-date notice (#22, browserCheck.ts).

export type CssApi = { supports(property: string, value: string): boolean; registerProperty?: unknown };

// Feature checks, not the user agent: color-mix() (Chrome 111, Safari 16.2, Firefox 113) and registered custom
// properties, Tailwind's @property (Firefox 128, Safari 16.4).
export function browserIsOutdated(css: CssApi | undefined): boolean {
  if (!css || typeof css.supports !== 'function') {
    return true;
  }

  return !css.supports('color', 'color-mix(in oklab, red, blue)') || typeof css.registerProperty !== 'function';
}
