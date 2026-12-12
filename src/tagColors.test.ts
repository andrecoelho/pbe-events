import { describe, expect, test } from 'bun:test';
import { TAG_COLORS, tagColorIndex, tagColors } from './tagColors';

const tags = [
  '2025',
  '2026',
  '2027',
  'Regional',
  'Practice',
  'Final',
  'Qualifier',
  'Español',
  'North',
  'South',
  'andre',
  'area',
  'conference',
  'division',
  'nevada',
  'nuc',
  'real',
  'test',
  'union',
  'utah'
];

describe('tagColors', () => {
  test('ignores case and outer spaces', () => {
    const color = tagColors(tags);

    expect(color('Regional')).toBe(color(' regional '));
    expect(color('ESPAÑOL')).toBe(color('español'));
  });

  test('gives every tag in a set its own color while the palette lasts', () => {
    const color = tagColors(tags);

    expect(new Set(tags.map(color)).size).toBe(Math.min(tags.length, TAG_COLORS.length));
  });

  test('tags next to each other alphabetically are not close in hue', () => {
    const sorted = [...tags].map((tag) => tag.toLowerCase()).sort();
    const color = tagColors(tags);

    for (let i = 1; i < sorted.length; i++) {
      const diff = Math.abs(color(sorted[i]!).hue - color(sorted[i - 1]!).hue);

      expect(Math.min(diff, 360 - diff)).toBeGreaterThanOrEqual(30);
    }
  });

  test('a tag keeps its color when unrelated tags come and go', () => {
    const alone = tagColors(['Regional'])('Regional');

    expect(alone).toBe(TAG_COLORS[tagColorIndex('Regional')]!);
    expect(tagColors(['Regional', 'Zzz'])('Regional')).toBe(alone);
  });

  test('a tag outside the set gets the color from its name', () => {
    expect(tagColors(['2027'])('Union')).toBe(TAG_COLORS[tagColorIndex('Union')]!);
  });

  test('more tags than colors still each get a color', () => {
    const many = Array.from({ length: 25 }, (_, i) => `tag ${i}`);
    const color = tagColors(many);

    for (const tag of many) {
      expect(TAG_COLORS).toContain(color(tag));
    }
  });

  test('past the palette, colors repeat evenly', () => {
    const many = Array.from({ length: 45 }, (_, i) => `tag ${i}`);
    const color = tagColors(many);
    const counts = TAG_COLORS.map((c) => many.filter((tag) => color(tag) === c).length);

    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
  });
});
