import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import topLevelAwait from 'vite-plugin-top-level-await'
import wasm from 'vite-plugin-wasm'
import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  plugins: [react(), tailwindcss(), wasm(), topLevelAwait()],
  assetsInclude: ['**/*.glb', '**/*.gltf', '**/*.fbx'],
  build: {
    // vite-plugin-top-level-await cannot down-level the wasm glue below esnext.
    target: 'esnext',
  },
  server: {
    port: 5173,
    fs: {
      allow: ['/Users/huhui/Projects/theatre'],
    },
    proxy: {
      '/api': 'http://127.0.0.1:8787',
    },
  },
  resolve: {
    dedupe: ['react', 'react-dom', 'three', '@react-three/fiber', '@dreamerbird/core'],
    alias: [
      {
        find: /^@dreamerbird\/camera-studio$/,
        replacement: '/Users/huhui/Projects/theatre/packages/camera-studio/src/index.ts',
      },
      {
        find: /^@dreamerbird\/core\/(.*)$/,
        replacement: '/Users/huhui/Projects/theatre/packages/core/src/$1',
      },
      {
        find: /^@dreamerbird\/core$/,
        replacement: '/Users/huhui/Projects/theatre/packages/core/src/index.ts',
      },
      {
        find: /^@dreamerbird\/studio\/(.*)$/,
        replacement: '/Users/huhui/Projects/theatre/packages/studio/src/$1',
      },
      {
        find: /^@dreamerbird\/utils\/(.*)$/,
        replacement: '/Users/huhui/Projects/theatre/packages/utils/src/$1',
      },
      {
        find: /^@dreamerbird\/utils$/,
        replacement: '/Users/huhui/Projects/theatre/packages/utils/src/index.ts',
      },
      {
        find: /^@dreamerbird\/dataverse$/,
        replacement: '/Users/huhui/Projects/theatre/packages/dataverse/src/index.ts',
      },
      {
        find: /^@dreamerbird\/react$/,
        replacement: '/Users/huhui/Projects/theatre/packages/react/src/index.ts',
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
