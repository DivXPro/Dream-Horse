import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  // dev smoke 只跑 smoke.spec.ts;packaged 套件走 playwright.packaged.config.ts,
  // 依赖 Task-6 打包产物,不能耦合进 `pnpm test:e2e`。
  testMatch: /smoke\.spec\.ts/,
  workers: 1,
  timeout: 180_000,
  retries: 0,
})
