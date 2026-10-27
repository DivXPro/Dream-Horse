import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildServer } from './server.js'
import { createObjectStorageFromEnv } from './storage/index.js'
import { createImageGenProvidersFromEnv } from './imagegen/index.js'
import { createVideoGenProvidersFromEnv } from './videogen/index.js'
import { createAgentLlmProvidersFromEnv } from './agent/llm/index.js'
import { agentAttachmentLimitsFromEnv } from './agent/attachments/config.js'

// The data dir always holds the sqlite db; the local storage backend just
// happens to default its object directory into it.
const dataDir = resolve(process.env['DATA_DIR'] ?? './data')
mkdirSync(dataDir, { recursive: true })

const { storage, presignTtlSeconds } = createObjectStorageFromEnv({
  env: process.env,
  defaultLocalDir: join(dataDir, 'assets'),
})
const imageGen = createImageGenProvidersFromEnv(process.env)
const videoGen = createVideoGenProvidersFromEnv(process.env)
const agentLlm = createAgentLlmProvidersFromEnv(process.env)

const app = await buildServer({
  dbPath: join(dataDir, 'app.db'),
  assetStorage: storage,
  presignTtlSeconds,
  imageGen,
  videoGen,
  agentLlm,
  agentAttachmentLimits: agentAttachmentLimitsFromEnv(process.env),
})

try {
  await app.listen({ port: 8787, host: '127.0.0.1' })
  console.log(`@dreamloom/server listening on http://127.0.0.1:8787 (data: ${dataDir})`)
} catch (err) {
  console.error(err)
  process.exit(1)
}
