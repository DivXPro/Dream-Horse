import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@dreamloom\/wrangler$/, replacement: fileURLToPath(new URL('../wrangler/src/index.ts', import.meta.url)) },
      { find: /^@dreamloom\/wrangler\/web$/, replacement: fileURLToPath(new URL('../wrangler/src/web.ts', import.meta.url)) },
      { find: /^@dreamloom\/wrangler-plugin-sdk$/, replacement: fileURLToPath(new URL('../wrangler-plugin-sdk/src/index.ts', import.meta.url)) },
    ],
  },
  test: { environment: 'jsdom', include: ['test/*.test.ts'] },
})
