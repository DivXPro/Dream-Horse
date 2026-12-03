import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { incomingCallSourceApi } from './consumer-fixture/vite.config.js'

export default defineConfig({
  plugins: [incomingCallSourceApi()],
  root: fileURLToPath(new URL('./consumer-fixture', import.meta.url)),
  define: {
    __WRANGLER_PLUGIN_ORIGIN__: JSON.stringify(process.env.WRANGLER_PLUGIN_ORIGIN ?? ''),
  },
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
      {
        find: /^@dreamloom\/wrangler-player$/,
        replacement: fileURLToPath(new URL('../../wrangler-player/dist/index.js', import.meta.url)),
      },
      {
        find: /^@dreamloom\/wrangler-player\/style\.css$/,
        replacement: fileURLToPath(new URL('../../wrangler-player/src/style.css', import.meta.url)),
      },
    ],
  },
  server: {
    host: '127.0.0.1',
    port: 4176,
    strictPort: true,
  },
})
