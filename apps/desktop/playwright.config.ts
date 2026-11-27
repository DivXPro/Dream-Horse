import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  // 内嵌桌面套件使用本地构建产物，packaged 套件走 playwright.packaged.config.ts，
  // 依赖 Task-6 打包产物,不能耦合进 `pnpm test:e2e`。
  testMatch: /(?:smoke|camera-studio|camera-agent|quit-shortcut)\.spec\.ts/,
  projects: [
    { name: 'desktop' },
    { name: 'camera-subprocess', testMatch: /camera-agent\.spec\.ts/ },
  ],
  workers: 1,
  timeout: 180_000,
  retries: 0,
})
