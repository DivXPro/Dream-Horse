import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import webConfig from '../../apps/web/vite.config.ts'

const reactPackage = (name: string) => fileURLToPath(
  new URL(`../../apps/web/node_modules/${name}`, import.meta.url),
)

export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  cacheDir: fileURLToPath(new URL('./node_modules/.vite', import.meta.url)),
  plugins: webConfig.plugins,
  resolve: {
    alias: [
      { find: 'react', replacement: reactPackage('react') },
      { find: 'react-dom', replacement: reactPackage('react-dom') },
      { find: '@', replacement: fileURLToPath(new URL('../../apps/web/src', import.meta.url)) },
    ],
  },
  server: { host: '127.0.0.1', port: 4197, strictPort: true },
})
