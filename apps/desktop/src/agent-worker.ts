import { createPublicKey } from 'node:crypto'
import { buildAgentService } from '@dreamloom/agent-service/runtime'
import { agentStepBudgetsFromEnv } from '@dreamloom/agent-runtime'
import { agentAttachmentLimitsFromEnv } from '@dreamloom/agent-runtime/agent/attachments/config'
import { ocrConfigFromEnv } from '@dreamloom/agent-runtime/agent/attachments/ocr/config'
import { OcrManager } from '@dreamloom/agent-runtime/agent/attachments/ocr/manager'
import { createCameraWorkerClient } from './agent-camera-process.js'
import { readDesktopAgentPlugins } from './agent-plugin-capabilities.js'
import type { AgentProcessSetup } from './agent-process.js'

const parentPort = process.parentPort
if (!parentPort) throw new Error('Desktop Agent requires an Electron utility process')

async function startAgent(setup: AgentProcessSetup, port: typeof parentPort) {
  const env = process.env
  const ocr = new OcrManager(ocrConfigFromEnv(env, setup.dataDir))
  const systemOrigin = new URL(setup.systemOrigin)
  const camera = createCameraWorkerClient((message) => port.postMessage(message))
  port.on('message', ({ data }) => { void camera.receive(data) })
  const { agentPluginsDir } = setup
  const editableDir = setup.creativeSkills?.editableDir ? new URL(setup.creativeSkills.editableDir) : undefined
  const app = buildAgentService({
    systemOrigin: () => systemOrigin,
    delegationPublicKey: createPublicKey(setup.delegationPublicKey),
    cameraStudioForTurn: camera.forTurn,
    providers: 'system',
    stepBudgets: agentStepBudgetsFromEnv(env),
    skillsDir: new URL(setup.skillsDir),
    ...(agentPluginsDir ? { loadPlugins: () => readDesktopAgentPlugins(agentPluginsDir, editableDir) } : {}),
    ...(setup.creativeSkills ? {
      creativeSkills: {
        bundledDir: new URL(setup.creativeSkills.bundledDir),
        ...(editableDir ? { editableDir } : {}),
      },
    } : {}),
    attachmentLimits: agentAttachmentLimitsFromEnv(env),
    ocr,
  })
  await app.listen({ host: '127.0.0.1', port: 0 })
  const address = app.server.address()
  if (!address || typeof address !== 'object') throw new Error('Desktop Agent did not bind a TCP port')
  port.postMessage({ port: address.port })
  ocr.prefetch()
}

parentPort.once('message', ({ data }) => {
  void startAgent(data as AgentProcessSetup, parentPort).catch((error: unknown) => {
    console.error('[desktop-agent] Unable to initialize the Agent process:', error)
    process.exit(1)
  })
})
