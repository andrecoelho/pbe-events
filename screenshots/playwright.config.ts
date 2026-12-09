// The screenshots for the landing page and the docs (#85): `bun run screenshots` (local only, not in CI). Playwright
// starts the server on its own port against POSTGRES_URL (a local database), each shot file makes a fresh copy of the
// demo event (the same content `db:seed` loads) and deletes it after, and the shots are written as WebP into the site:
// docs images in site/docs/images/, the landing page's in site/images/. Commit them with the change that needs them.
// One shot: `bun run screenshots -g "run page"`.
import { defineConfig, devices } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const port = Number(process.env.SCREENSHOTS_PORT ?? 4511);

export default defineConfig({
  testDir: '.',
  testMatch: '*.shots.ts',
  fullyParallel: true,
  retries: 0,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://localhost:${port}`,
    // 1280 CSS pixels wide, saved at 2x so text stays sharp on high-density screens.
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
    colorScheme: 'light',
    screenshot: 'only-on-failure'
  },
  projects: [{ name: 'chromium' }],
  webServer: {
    command: 'bun src/server/index.ts',
    cwd: '..',
    url: `http://localhost:${port}/api/health`,
    reuseExistingServer: false,
    timeout: 30_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      PORT: String(port),
      NODE_ENV: 'test',
      PBE_APP_DATA_PATH: tmpdir(),
      ...(process.env.POSTGRES_URL ? { POSTGRES_URL: process.env.POSTGRES_URL } : {})
    }
  },
  outputDir: join('..', 'test-results', 'screenshots')
});
