import { fileURLToPath } from 'node:url'
import { defineWorkspace } from 'vitest/config'

const coreSource = fileURLToPath(
  new URL('./packages/script-core/src/index.ts', import.meta.url),
)

export default defineWorkspace([
  {
    root: 'packages/script-core',
    test: {
      name: 'script-core',
      environment: 'node',
      include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    },
  },
  {
    root: 'packages/script-react',
    resolve: {
      alias: {
        '@dreamloom/script-core': coreSource,
      },
    },
    test: {
      name: 'script-react',
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
      exclude: ['**/playground/**'],
    },
  },
])
