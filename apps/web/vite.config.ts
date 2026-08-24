import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import topLevelAwait from 'vite-plugin-top-level-await'
import wasm from 'vite-plugin-wasm'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  plugins: [react(), tailwindcss(), wasm(), topLevelAwait()],
  build: {
    // vite-plugin-top-level-await cannot down-level the wasm glue below esnext.
    target: 'esnext',
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8787',
    },
  },
  resolve: {
    // Exact-match aliases to package sources; subpaths resolve via exports.
    alias: [
      {
        find: /^@dreamloom\/script-core$/,
        replacement: fileURLToPath(
          new URL('../../packages/script-core/src/index.ts', import.meta.url),
        ),
      },
      {
        find: /^@dreamloom\/script-react$/,
        replacement: fileURLToPath(
          new URL('../../packages/script-react/src/index.ts', import.meta.url),
        ),
      },
      {
        find: /^@$/,
        replacement: fileURLToPath(new URL('./src', import.meta.url)),
      },
      {
        find: /^@\/(.*)$/,
        replacement: fileURLToPath(new URL('./src/$1', import.meta.url)),
      },
    ],
  },
})
