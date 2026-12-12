import { defineConfig, devices } from '@playwright/test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * App-level e2e (apps/web + apps/server, real HTTP): distinct ports from the
 * playground suite (4173) so both can coexist — server 8787, web dev 5173.
 *
 * Fresh server state per run: `test:e2e:app` runs through the root
 * `scripts/with-temp-dir.mjs` wrapper, which points TMPDIR at a fresh run
 * directory and removes it after webServer and its SQLite connection close.
 */
const appE2eDataDir = join(tmpdir(), 'dreamloom-e2e-data')
process.env.DREAMLOOM_E2E_DATA_DIR = appE2eDataDir
const pnpm = process.env.DREAMLOOM_E2E_USE_COREPACK === '1' ? 'corepack pnpm' : 'pnpm'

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
    locale: 'zh-CN',
    trace: 'on-first-retry',
    ...devices['Desktop Chrome'],
    channel: 'chromium',
    headless: true,
  },
  webServer: [
    {
      command: `${pnpm} --filter @dreamloom/server start`,
      url: 'http://127.0.0.1:8787/api/health',
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        DATA_DIR: appE2eDataDir,
        IMAGE_GEN_DEFAULT_PROVIDER: 'seedream',
        ARK_API_KEY: 'app-e2e-local',
        ARK_BASE_URL: 'http://127.0.0.1:9',
      },
    },
    {
      command: `${pnpm} --filter @dreamloom/web dev --host 127.0.0.1 --port 5173`,
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
})
