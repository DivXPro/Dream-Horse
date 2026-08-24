import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildServer } from './server.js'

const dataDir = resolve(process.env['DATA_DIR'] ?? './data')
mkdirSync(dataDir, { recursive: true })
mkdirSync(join(dataDir, 'assets'), { recursive: true })

const app = await buildServer({
  dbPath: join(dataDir, 'app.db'),
  assetsDir: join(dataDir, 'assets'),
})

try {
  await app.listen({ port: 8787, host: '127.0.0.1' })
  console.log(`@dreamloom/server listening on http://127.0.0.1:8787 (data: ${dataDir})`)
} catch (err) {
  console.error(err)
  process.exit(1)
}
