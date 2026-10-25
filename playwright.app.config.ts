import { defineConfig, devices } from '@playwright/test'

/**
 * App-level e2e (apps/web + apps/server, real HTTP): distinct ports from the
 * playground suite (4173) so both can coexist — server 8787, web dev 5173.
 *
 * Fresh server state per run: the root `test:e2e:app` script `rm -rf`s this
 * dir BEFORE invoking playwright. The cleanup cannot live here or in a
 * globalSetup/beforeAll: the config module is re-evaluated inside every
 * worker process, and webServer launches before globalSetup — either hook
 * would unlink the data dir out from under the already-running server
 * (open SQLite handle). Measured on playwright 1.62, kept as comments so
 * nobody "tidies" the rm back into a hook.
 */
const E2E_DATA_DIR = '/tmp/dreamloom-e2e-data'

export default defineConfig({
  testDir: './apps/web/e2e',
  globalSetup: './apps/web/e2e/global-setup.ts',
  // All specs drive ONE browser session against ONE shared server-side
  // workspace (single DATA_DIR) — parallel workers would edit the same
  // document concurrently and race each other's block-level assertions.
  workers: 1,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    trace: 'on-first-retry',
    // Headed mode uses the full Chromium binary (the v1234 headless shell is
    // unavailable on this network); CI installs it via `playwright install`.
    headless: false,
    ...devices['Desktop Chrome'],
  },
  webServer: [
    {
      command: 'pnpm --filter @dreamloom/server start',
      url: 'http://127.0.0.1:8787/api/health',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { ...process.env, DATA_DIR: E2E_DATA_DIR } as Record<string, string>,
    },
    {
      command: 'pnpm --filter @dreamloom/web dev --host 127.0.0.1 --port 5173',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
})
