import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import topLevelAwait from 'vite-plugin-top-level-await'
import wasm from 'vite-plugin-wasm'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const requireTheatre = createRequire(import.meta.url)
const { version: theatreVersion } = requireTheatre(
  '/Users/huhui/Projects/theatre/packages/core/package.json',
) as { version: string }
const definedGlobals = {
  'global.Set': 'Set',
  'process.env.BUILT_FOR_PLAYGROUND': JSON.stringify('false'),
  'process.env.THEATRE_VERSION': JSON.stringify(theatreVersion),
  'process.env.BACKEND_URL': JSON.stringify('https://app.theatrejs.com'),
}
const { getAliasesFromTsConfigForRollup } = requireTheatre(
  '/Users/huhui/Projects/theatre/devEnv/getAliasesFromTsConfig.js',
) as {
  getAliasesFromTsConfigForRollup: () => Array<{ find: RegExp; replacement: string }>
}

export default defineConfig({
  plugins: [react(), tailwindcss(), wasm(), topLevelAwait()],
  assetsInclude: ['**/*.glb', '**/*.gltf', '**/*.fbx'],
  define: definedGlobals,
  optimizeDeps: {
    exclude: ['@dreamerbird/core', '@dreamerbird/studio'],
  },
  build: {
    // vite-plugin-top-level-await cannot down-level the wasm glue below esnext.
    target: 'esnext',
  },
  server: {
    port: 5173,
    fs: {
      allow: [fileURLToPath(new URL('../..', import.meta.url)), '/Users/huhui/Projects/theatre'],
    },
    proxy: {
      '/api': 'http://127.0.0.1:8787',
    },
  },
  resolve: {
    dedupe: ['react', 'react-dom', 'three', '@react-three/fiber', '@dreamerbird/core'],
    alias: [
      {
        find: /^@dreamerbird\/camera-studio\/library-source$/,
        replacement: '/Users/huhui/Projects/theatre/packages/camera-studio/src/assetLibrary/source.ts',
      },
      ...getAliasesFromTsConfigForRollup(),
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
