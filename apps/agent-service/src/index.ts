import { createPublicKey } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { agentStepBudgetsFromEnv, createAgentLlmProvidersFromEnv } from '@dreamloom/agent-runtime'
import { agentAttachmentLimitsFromEnv } from '@dreamloom/agent-runtime/agent/attachments/config'
import { ocrConfigFromEnv } from '@dreamloom/agent-runtime/agent/attachments/ocr/config'
import { OcrManager } from '@dreamloom/agent-runtime/agent/attachments/ocr/manager'
import { parseAgentOrigin } from '@dreamloom/agent-runtime/http'
import { createHeadlessCamera } from './headless-camera.js'
import { buildAgentService } from './runtime.js'

const env = process.env
const publicKeyFile = env['AGENT_DELEGATION_PUBLIC_KEY_FILE']
if (!publicKeyFile) throw new Error('AGENT_DELEGATION_PUBLIC_KEY_FILE is required')
const systemOrigin = parseAgentOrigin(env['AGENT_SYSTEM_URL'] ?? 'http://127.0.0.1:8787')
const providers = createAgentLlmProvidersFromEnv(env)
const cameraFile = env['AGENT_MCP_CAMERA_BINDING_FILE']
const camera = cameraFile ? createHeadlessCamera({
  ...JSON.parse(readFileSync(cameraFile, 'utf8')),
  chromiumSandbox: true,
}) : undefined
const app = buildAgentService({
  ...(camera && { mcpCameraStudio: camera.bind }),
  systemOrigin: () => systemOrigin,
  delegationPublicKey: createPublicKey(readFileSync(publicKeyFile)),
  providers: () => providers,
  stepBudgets: agentStepBudgetsFromEnv(env),
  attachmentLimits: agentAttachmentLimitsFromEnv(env),
  ocr: new OcrManager(ocrConfigFromEnv(env, resolve(env['AGENT_DATA_DIR'] ?? './data'))),
})
if (camera) app.addHook('onClose', async () => camera.close())
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  }))
}
const origin = await app.listen({ host: env['HOST'] ?? '127.0.0.1', port: Number(env['PORT'] ?? 8788) })
console.log(`@dreamloom/agent-service listening on ${origin}`)
