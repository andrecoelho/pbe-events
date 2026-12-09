// Browser tests for running an event (#78): e2e/*.e2e.ts, run with `bun run test:e2e`. Playwright runs them in
// Node and starts the server below on its own port, against POSTGRES_URL (a local database; each test makes its
// own event). Chromium runs every test (`bun run test:e2e`). WebKit (Safari, and every browser on an iPad) and Firefox
// run a smoke subset (#22): the team-page tests (@team) and the Grade page (@grade), `bun run test:e2e:smoke`, on the Mac
// before each release. CI runs Chromium only (docs/BROWSER_SUPPORT.md).
import { defineConfig, devices } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const port = Number(process.env.E2E_PORT ?? 4510);

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // Each test opens 3–6 browser contexts. Playwright's default (half the cores: 8 on a 16-core Mac) saturates the
  // machine: clicks take seconds, the longest tests pass 30 s, and connecting can miss a 5 s expect (#109). 4 is as
  // fast and steady.
  workers: process.env.CI ? 2 : 4,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    screenshot: 'only-on-failure'
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], trace: 'retain-on-failure' } },
    // No trace: recording one in WebKit makes the run tests fail (the host's Start never shows the first slide).
    { name: 'webkit', grep: /@team|@grade/, use: { ...devices['Desktop Safari'] } },
    { name: 'firefox', grep: /@team|@grade/, use: { ...devices['Desktop Firefox'], trace: 'retain-on-failure' } }
  ],
  webServer: {
    command: 'bun src/server/index.ts',
    url: `http://localhost:${port}/api/health`,
    reuseExistingServer: false,
    timeout: 30_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      PORT: String(port),
      NODE_ENV: 'test',
      PBE_APP_DATA_PATH: process.env.E2E_APP_DATA_PATH ?? tmpdir(),
      ...(process.env.POSTGRES_URL ? { POSTGRES_URL: process.env.POSTGRES_URL } : {})
    }
  },
  outputDir: join('test-results', 'e2e')
});
