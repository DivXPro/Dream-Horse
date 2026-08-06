import { defineWorkspace } from 'vitest/config'

export default defineWorkspace([
  {
    root: 'packages/screenplay-core',
    test: {
      name: 'screenplay-core',
      environment: 'node',
    },
  },
  {
    root: 'packages/screenplay-react',
    test: {
      name: 'screenplay-react',
      environment: 'jsdom',
      setupFiles: ['@testing-library/jest-dom/vitest'],
    },
  },
])
