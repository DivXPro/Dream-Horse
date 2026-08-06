import { fileURLToPath } from 'node:url'
import { defineWorkspace } from 'vitest/config'

const coreSource = fileURLToPath(
  new URL('./packages/screenplay-core/src/index.ts', import.meta.url),
)

export default defineWorkspace([
  {
    root: 'packages/screenplay-core',
    test: {
      name: 'screenplay-core',
      environment: 'node',
      include: ['test/**/*.test.ts'],
    },
  },
  {
    root: 'packages/screenplay-react',
    resolve: {
      alias: {
        '@dreamloom/screenplay-core': coreSource,
      },
    },
    test: {
      name: 'screenplay-react',
      environment: 'jsdom',
      globals: true,
      setupFiles: ['@testing-library/jest-dom/vitest'],
      include: ['src/**/*.test.{ts,tsx}'],
      exclude: ['**/playground/**'],
    },
  },
])
