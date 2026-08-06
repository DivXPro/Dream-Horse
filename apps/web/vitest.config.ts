import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@dreamloom/screenplay-core': fileURLToPath(
        new URL('../../packages/screenplay-core/src/index.ts', import.meta.url),
      ),
      '@dreamloom/screenplay-react': fileURLToPath(
        new URL('../../packages/screenplay-react/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['@testing-library/jest-dom/vitest'],
    include: ['src/**/*.test.{ts,tsx}'],
    passWithNoTests: true,
  },
})
