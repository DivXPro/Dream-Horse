import react from '@vitejs/plugin-react'
import topLevelAwait from 'vite-plugin-top-level-await'
import wasm from 'vite-plugin-wasm'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react(), wasm(), topLevelAwait()],
  resolve: {
    // Exact-match aliases only: subpaths like `@dreamloom/screenplay-react/styles.css`
    // must keep resolving through the package export map, not the source entry.
    alias: [
      {
        find: /^@dreamloom\/screenplay-core$/,
        replacement: fileURLToPath(
          new URL('../../screenplay-core/src/index.ts', import.meta.url),
        ),
      },
      {
        find: /^@dreamloom\/screenplay-react$/,
        replacement: fileURLToPath(new URL('../src/index.ts', import.meta.url)),
      },
    ],
  },
})
