import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

export default defineConfig({
  root: fileURLToPath(new URL('./consumer-fixture', import.meta.url)),
  resolve: {
    alias: [
      {
        find: /^@dreamloom\/wrangler$/,
        replacement: fileURLToPath(new URL('../dist/index.js', import.meta.url)),
      },
      {
        find: /^@dreamloom\/wrangler\/web$/,
        replacement: fileURLToPath(new URL('../dist/web.js', import.meta.url)),
      },
    ],
  },
  server: {
    host: '127.0.0.1',
    port: 4176,
    strictPort: true,
  },
})
