import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const three = resolve(dirname(require.resolve('three', { paths: [root, resolve(root, '../../../apps/web')] })), '..')
const cacheDir = await mkdtemp(join(tmpdir(), 'skeleton-preview-'))
const server = await createServer({
  root, cacheDir, configFile: false,
  resolve: { alias: [
    { find: /^three$/, replacement: join(three, 'build/three.module.js') },
    { find: 'three/addons', replacement: join(three, 'examples/jsm') },
  ] },
  server: { host: '127.0.0.1', port: Number(process.argv[2] ?? 4173), strictPort: true,
    fs: { allow: [resolve(root, '..'), three, cacheDir, dirname(require.resolve('vite/package.json'))] } },
})
async function close() {
  await server.close()
  await rm(cacheDir, { recursive: true, force: true })
}
process.once('SIGINT', close)
process.once('SIGTERM', close)
try {
  await server.listen()
  server.printUrls()
} catch (error) {
  await close()
  throw error
}
