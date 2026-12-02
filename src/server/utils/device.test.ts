import { describe, expect, test } from 'bun:test';
import { describeDevice } from '@/server/utils/device';

describe('describeDevice', () => {
  test('names the browser and platform', () => {
    expect(
      describeDevice(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
      )
    ).toBe('Chrome on Mac');
    expect(
      describeDevice(
        'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
      )
    ).toBe('Safari on iPad');
    expect(describeDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0 Safari/537.36 Edg/131.0')).toBe(
      'Edge on Windows'
    );
  });

  test('is empty for an unknown or missing User-Agent', () => {
    expect(describeDevice('curl/8.0')).toBe('');
    expect(describeDevice(null)).toBe('');
  });
});
