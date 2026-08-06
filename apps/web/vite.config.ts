import react from '@vitejs/plugin-react'
import topLevelAwait from 'vite-plugin-top-level-await'
import wasm from 'vite-plugin-wasm'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  plugins: [react(), wasm(), topLevelAwait()],
  build: {
    // vite-plugin-top-level-await cannot down-level the wasm glue below esnext.
    target: 'esnext',
  },
  resolve: {
    // Exact-match aliases to package sources; subpaths resolve via exports.
    alias: [
      {
        find: /^@dreamloom\/screenplay-core$/,
        replacement: fileURLToPath(
          new URL('../../packages/screenplay-core/src/index.ts', import.meta.url),
        ),
      },
      {
        find: /^@dreamloom\/screenplay-react$/,
        replacement: fileURLToPath(
          new URL('../../packages/screenplay-react/src/index.ts', import.meta.url),
        ),
      },
    ],
  },
})
