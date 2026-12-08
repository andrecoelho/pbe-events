import { describe, expect, test } from 'bun:test';
import { TAG_COLORS, tagColorIndex, tagColors } from './tagColors';

const tags = ['2025', '2026', '2027', 'Regional', 'Practice', 'Final', 'Qualifier', 'Español', 'North', 'South'];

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
});
