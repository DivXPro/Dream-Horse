import react from '@vitejs/plugin-react'
import topLevelAwait from 'vite-plugin-top-level-await'
import wasm from 'vite-plugin-wasm'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react(), wasm(), topLevelAwait()],
  build: {
    // vite-plugin-top-level-await cannot down-level the wasm glue below esnext.
    target: 'esnext',
  },
  resolve: {
    // Exact-match aliases only: subpaths like `@dreamloom/script-react/styles.css`
    // must keep resolving through the package export map, not the source entry.
    alias: [
      {
        find: /^@dreamloom\/script-core$/,
        replacement: fileURLToPath(
          new URL('../../script-core/src/index.ts', import.meta.url),
        ),
      },
      {
        find: /^@dreamloom\/script-react$/,
        replacement: fileURLToPath(new URL('../src/index.ts', import.meta.url)),
      },
    ],
  },
})
