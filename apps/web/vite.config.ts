import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import wasm from 'vite-plugin-wasm'
import { defineConfig, normalizePath, type Plugin } from 'vite'
import { cp } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { createRequire } from 'node:module'

const requireFromWeb = createRequire(import.meta.url)

function cameraCatalog(): Plugin {
  const prefix = '/camera-studio-catalog/'
  // The published Camera Studio package ships its catalog beside dist/.
  const entry = requireFromWeb.resolve('@dreamerbird/camera-studio')
  const source = normalizePath(resolve(dirname(entry), '../assets'))
  let output: string
  return {
    name: 'dreamloom-camera-catalog',
    configResolved(config) {
      output = resolve(config.root, config.build.outDir, prefix.slice(1))
    },
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        if (request.url?.startsWith(prefix)) {
          request.url = `/@fs/${source}/${request.url.slice(prefix.length)}`
        }
        next()
      })
    },
    async writeBundle() {
      await cp(source, output, {
        recursive: true,
        filter: (path) => normalizePath(path) !== `${source}/poseThumbs`,
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), wasm(), cameraCatalog()],
  build: {
    // Keep native top-level await for WASM. Rewriting lazy chunks can break
    // Three.js class static initializers that refer to the class itself.
    target: 'esnext',
  },
  server: {
    port: 5173,
    ...(process.env.DREAMLOOM_E2E_DATA_DIR && { watch: null }),
    fs: {
      allow: [fileURLToPath(new URL('../..', import.meta.url))],
    },
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', ws: true },
    },
  },
  resolve: {
    dedupe: ['react', 'react-dom', 'three', '@react-three/fiber', '@dreamerbird/core'],
    alias: [
      {
        find: '@dreamloom/script-core/camera-agent',
        replacement: fileURLToPath(new URL('../../packages/script-core/src/camera-agent.ts', import.meta.url)),
      },
      // Use the same parsers as Camera Studio without mounting or reconfiguring its singleton.
      {
        find: '@camera-sdk',
        replacement: dirname(requireFromWeb.resolve('@dreamerbird/camera-studio')),
      },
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
        find: /^@dreamloom\/wrangler$/,
        replacement: fileURLToPath(new URL('../../packages/wrangler/src/index.ts', import.meta.url)),
      },
      {
        find: /^@dreamloom\/wrangler\/web$/,
        replacement: fileURLToPath(new URL('../../packages/wrangler/src/web.ts', import.meta.url)),
      },
      {
        find: /^@dreamloom\/wrangler-player$/,
        replacement: fileURLToPath(new URL('../../packages/wrangler-player/src/index.ts', import.meta.url)),
      },
      {
        find: /^@dreamloom\/wrangler-player\/style\.css$/,
        replacement: fileURLToPath(new URL('../../packages/wrangler-player/src/style.css', import.meta.url)),
      },
      {
        find: /^@dreamloom\/wrangler-plugin-sdk$/,
        replacement: fileURLToPath(new URL('../../packages/wrangler-plugin-sdk/src/index.ts', import.meta.url)),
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
