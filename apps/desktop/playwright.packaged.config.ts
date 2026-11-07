import { defineConfig } from '@playwright/test'

/**
 * 安装包级 E2E:跑真实打包产物(非 dev shell)。
 * 与 playwright.config.ts(dev smoke)隔离;产物未构建时套件整体跳过。
 */
export default defineConfig({
  testDir: 'e2e',
  testMatch: 'packaged.spec.ts',
  workers: 1,
  timeout: 120_000,
  retries: 0,
})
