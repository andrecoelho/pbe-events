import { describe, expect, test } from 'bun:test';
import { suggestEmail } from './emailTypo';

describe('suggestEmail', () => {
  test.each([
    ['ana@gmial.com', 'ana@gmail.com'],
    ['ana@gmail.con', 'ana@gmail.com'],
    ['ana@gmai.com', 'ana@gmail.com'],
    ['ana@gnail.com', 'ana@gmail.com'],
    ['ana@gmail.co', 'ana@gmail.com'],
    ['ana@GMAIL.CMO', 'ana@gmail.com'],
    ['ana@yahooo.com', 'ana@yahoo.com'],
    ['ana@hotmial.com', 'ana@hotmail.com'],
    ['ana@outlok.com', 'ana@outlook.com'],
    ['ana@iclod.com', 'ana@icloud.com'],
    ['ana@comcast.ent', 'ana@comcast.net'],
    ['ana@gmail.cm', 'ana@gmail.com'],
    ['ana@hotmial.co.uk', 'ana@hotmail.co.uk']
  ])('%s → %s', (typed, suggested) => {
    expect(suggestEmail(typed)).toBe(suggested);
  });

  test.each([
    'ana@gmail.com',
    'ana@Gmail.com',
    'ana@mail.com',
    'ana@ymail.com',
    'ana@live.com',
    'ana@me.com',
    'pastor@centralsda.org',
    'ana@school.edu',
    'ana@gma.org',
    'ana@hotmail.fr',
    'ana@yahoo.de',
    'ana@yahoo.com.mx',
    'ana',
    'ana@',
    '@gmail.com'
  ])('leaves %s alone', (email) => {
    expect(suggestEmail(email)).toBeNull();
  });
});
