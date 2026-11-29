import { resolve } from 'node:path'
import { createServerRuntime, listenOptionsFromEnv, localCliEnv } from './runtime.js'
import { remoteAgentFromEnv } from './agent/remote.js'

// CLI 入口:装配逻辑在 runtime.ts,桌面宿主(Electron main)复用同一模块。
// 监听参数仍可由 HOST/PORT 覆盖;SIGINT/SIGTERM 优雅关闭(sweep + sqlite)。

const env = localCliEnv(process.env)
const dataDir = resolve(env['DATA_DIR'] ?? './data')
const remoteAgent = remoteAgentFromEnv(env)
const listen = listenOptionsFromEnv(env)
const runtime = await createServerRuntime({
  dataDir,
  env,
  browserCamera: process.argv.includes('--dev-camera-agent') &&
    /^(?:127\.0\.0\.1|localhost|::1)$/.test(listen.host),
  ...(remoteAgent ? { remoteAgent } : {}),
})
const { app } = runtime

let shuttingDown = false
async function shutdown(): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  await runtime.close()
  process.exit(0)
}
process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())

const { host, port } = listen
try {
  await app.listen({ host, port })
  console.log(`@dreamloom/server listening on http://${host}:${port} (data: ${runtime.dataDir})`)
} catch (err) {
  console.error(err)
  process.exit(1)
}
