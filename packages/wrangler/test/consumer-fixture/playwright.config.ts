import { defineConfig } from '@playwright/test'

const origin = 'http://127.0.0.1:4175'

export default defineConfig({
  testDir: '.',
  expect: { timeout: 10_000 },
  use: {
    baseURL: origin,
    browserName: 'chromium',
    channel: 'chromium',
    headless: true,
  },
  webServer: {
    command: 'pnpm exec vite --host 127.0.0.1 --port 4175 --strictPort',
    url: origin,
    reuseExistingServer: false,
  },
})
