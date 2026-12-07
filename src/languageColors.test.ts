import { describe, expect, test } from 'bun:test';
import {
  apcaContrast,
  colorDistance,
  contrast,
  LANGUAGE_COLORS,
  nextLanguageColor,
  parseColor,
  textColorOn
} from './languageColors';

describe('nextLanguageColor', () => {
  test('from scratch, each next color is the one farthest from those before', () => {
    const picked: string[] = [];

    for (let i = 0; i < LANGUAGE_COLORS.length; i++) {
      picked.push(nextLanguageColor(picked));
    }

    expect(picked.slice(0, 4)).toEqual(['#2563eb', '#c2410c', '#15803d', '#a21caf']);
    expect(new Set(picked).size).toBe(LANGUAGE_COLORS.length);
  });

  test('stays away from colors picked by hand, not only exact palette colors', () => {
    // A deeper blue rules out the palette's blue as surely as the blue itself.
    expect(nextLanguageColor(['#002feb'])).toBe(nextLanguageColor([LANGUAGE_COLORS[0]]));
    // A blue, an amber and a pink: the dark brown is the most different.
    expect(nextLanguageColor(['#002feb', '#e98d0c', '#eb2498'])).toBe('#78350f');
  });

  test('always picks the palette color farthest from the nearest one in use', () => {
    const used = ['#002feb', '#e98d0c', '#eb2498', '#2563eb', ...LANGUAGE_COLORS.slice(5)];
    const picked = nextLanguageColor(used);
    const nearest = (color: string) => Math.min(...used.map((other) => colorDistance(color, other)));

    expect(LANGUAGE_COLORS.every((color) => nearest(color) <= nearest(picked))).toBe(true);
  });
});

test('parseColor reads #rgb and #rrggbb', () => {
  expect(parseColor(' #ABC ')).toBe('#aabbcc');
  expect(parseColor('2563EB')).toBe('#2563eb');
  expect(parseColor('#12345')).toBeNull();
  expect(parseColor('blue')).toBeNull();
});

test('the palette is far apart, and every color carries white text at WCAG AA', () => {
  for (const [i, color] of LANGUAGE_COLORS.entries()) {
    expect(textColorOn(color)).toBe('#ffffff');
    expect(contrast(color, '#ffffff')).toBeGreaterThanOrEqual(4.5);

    for (const other of LANGUAGE_COLORS.slice(i + 1)) {
      expect(colorDistance(color, other)).toBeGreaterThan(0.085);
    }
  }
});

test('text is white or black, whichever APCA reads better', () => {
  // A medium blue: white, though WCAG 2's ratio would say black.
  expect(textColorOn('#7086db')).toBe('#ffffff');
  expect(textColorOn('#ff932e')).toBe('#000000');
  expect(textColorOn('#ffff00')).toBe('#000000');
  expect(textColorOn('#000000')).toBe('#ffffff');

  for (const color of ['#7086db', '#ff932e', '#777777', '#ffffff']) {
    const text = textColorOn(color);
    const other = text === '#ffffff' ? '#000000' : '#ffffff';

    expect(apcaContrast(text, color)).toBeGreaterThanOrEqual(apcaContrast(other, color));
  }
});
