// Browser tests for running an event (#78): e2e/*.e2e.ts, run with `bun run test:e2e`. Playwright runs them in
// Node and starts the server below on its own port, against POSTGRES_URL (a local database; each test makes its
// own event). Chromium runs every test; WebKit (teams use iPads) runs the ones tagged @team.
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
  workers: process.env.CI ? 2 : undefined,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    screenshot: 'only-on-failure'
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], trace: 'retain-on-failure' } },
    // No trace: recording one makes WebKit about ten times slower. Even so, WebKit on CI's Linux runners takes
    // several times as long as Chromium, hence the longer limits.
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
      grep: /@team/,
      timeout: 90_000,
      expect: { timeout: 15_000 }
    }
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
