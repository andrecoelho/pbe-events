import { describe, expect, test } from 'bun:test';
import { appUrl, eventIdFromPath, eventUrl, movedAppUrl } from './eventUrls';

describe('appUrl', () => {
  test('puts the page under /app', () => {
    expect(appUrl()).toBe('/app');
    expect(appUrl('/settings')).toBe('/app/settings');
  });
});

describe('eventUrl', () => {
  test('builds the home and section URLs', () => {
    expect(eventUrl('abc')).toBe('/app/events/abc');
    expect(eventUrl('abc', 'questions')).toBe('/app/events/abc/questions');
  });
});

describe('eventIdFromPath', () => {
  test('reads the id from the home and section URLs', () => {
    expect(eventIdFromPath('/app/events/abc')).toBe('abc');
    expect(eventIdFromPath('/app/events/abc/')).toBe('abc');
    expect(eventIdFromPath('/app/events/abc/teams')).toBe('abc');
  });

  test('ignores other paths', () => {
    expect(eventIdFromPath('/events/abc')).toBeUndefined();
    expect(eventIdFromPath('/app/events')).toBeUndefined();
    expect(eventIdFromPath('/app/teams/abc')).toBeUndefined();
    expect(eventIdFromPath('/app/events/abc/teams/extra')).toBeUndefined();
  });
});

describe('movedAppUrl', () => {
  test('maps every old event page to its workspace URL', () => {
    expect(movedAppUrl('/questions/abc')).toBe('/app/events/abc/questions');
    expect(movedAppUrl('/run/abc/')).toBe('/app/events/abc/run');
    expect(movedAppUrl('/results/abc')).toBe('/app/events/abc/results');
  });

  test('moves the app pages from before /app under it', () => {
    expect(movedAppUrl('/events/abc')).toBe('/app/events/abc');
    expect(movedAppUrl('/events/abc/grade')).toBe('/app/events/abc/grade');
    expect(movedAppUrl('/settings')).toBe('/app/settings');
    expect(movedAppUrl('/admin')).toBe('/app/admin');
    expect(movedAppUrl('/admin/events/abc')).toBe('/app/admin/events/abc');
  });

  test('leaves other paths alone', () => {
    expect(movedAppUrl('/')).toBeNull();
    expect(movedAppUrl('/app')).toBeNull();
    expect(movedAppUrl('/app/events/abc')).toBeNull();
    expect(movedAppUrl('/docs')).toBeNull();
    expect(movedAppUrl('/questions')).toBeNull();
    expect(movedAppUrl('/runs/abc')).toBeNull();
    expect(movedAppUrl('/administrator')).toBeNull();
    expect(movedAppUrl('/join/K7P4QX')).toBeNull();
  });
});
