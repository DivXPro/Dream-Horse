import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    dedupe: ['react', 'react-dom', 'three', '@react-three/fiber', '@dreamerbird/core'],
    alias: {
      '@workbench-runtime': fileURLToPath(new URL('./node_modules/@dreamerbird/workbench/dist/runtime.js', import.meta.url)),
      '@camera-sdk': fileURLToPath(new URL('./node_modules/@dreamerbird/workbench/dist/scene', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@dreamloom/script-core/p3': fileURLToPath(
        new URL('../../packages/script-core/src/p3.ts', import.meta.url),
      ),
      '@dreamloom/script-core/camera-agent': fileURLToPath(
        new URL('../../packages/script-core/src/camera-agent.ts', import.meta.url),
      ),
      '@dreamloom/script-core': fileURLToPath(
        new URL('../../packages/script-core/src/index.ts', import.meta.url),
      ),
      '@dreamloom/script-react': fileURLToPath(
        new URL('../../packages/script-react/src/index.ts', import.meta.url),
      ),
      '@dreamloom/wrangler/web': fileURLToPath(
        new URL('../../packages/wrangler/src/web.ts', import.meta.url),
      ),
      '@dreamloom/wrangler': fileURLToPath(
        new URL('../../packages/wrangler/src/index.ts', import.meta.url),
      ),
      '@dreamloom/wrangler-player/style.css': fileURLToPath(
        new URL('../../packages/wrangler-player/src/style.css', import.meta.url),
      ),
      '@dreamloom/wrangler-player': fileURLToPath(
        new URL('../../packages/wrangler-player/src/index.ts', import.meta.url),
      ),
      '@dreamloom/wrangler-plugin-sdk': fileURLToPath(
        new URL('../../packages/wrangler-plugin-sdk/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['@testing-library/jest-dom/vitest', './vitest.setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx}'],
    passWithNoTests: true,
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
})
