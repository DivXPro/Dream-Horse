import { defineConfig } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const port = Number(process.env.WRANGLER_CONSUMER_PORT ?? 4175)
const origin = `http://127.0.0.1:${port}`
const production = process.env.WRANGLER_CONSUMER_PRODUCTION === '1'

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
    command: `vite ${production ? 'preview ' : ''}--host 127.0.0.1 --port ${port} --strictPort`,
    cwd: fileURLToPath(new URL('.', import.meta.url)),
    url: origin,
    reuseExistingServer: false,
  },
})
