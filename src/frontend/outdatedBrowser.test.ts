import { describe, expect, test } from 'bun:test';
import { browserIsOutdated } from '@/frontend/outdatedBrowser';

const css = (colorMix: boolean, registerProperty: boolean) => ({
  supports: (property: string, value: string) => property === 'color' && value.startsWith('color-mix(') && colorMix,
  ...(registerProperty ? { registerProperty: () => {} } : {})
});

describe('browserIsOutdated', () => {
  test('a browser with color-mix() and registered properties is supported', () => {
    expect(browserIsOutdated(css(true, true))).toBe(false);
  });

  test('missing either feature, or CSS itself, is out of date', () => {
    expect(browserIsOutdated(css(false, true))).toBe(true); // e.g. Chrome 110
    expect(browserIsOutdated(css(true, false))).toBe(true); // e.g. Firefox 127, Safari 16.3
    expect(browserIsOutdated(undefined)).toBe(true);
  });
});
