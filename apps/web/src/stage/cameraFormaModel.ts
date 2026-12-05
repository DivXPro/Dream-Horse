import type { CameraStudioApi, WritableLibrarySource } from '@dreamerbird/camera-studio'
import { CameraAgentError, createId, type CameraAgentCommand, type CameraAgentResult } from '@dreamloom/script-core'
import { editCameraStage } from './cameraStageAgent.js'
import { assertCameraAgentActive } from './desktopCamera.js'
import type { FormaModelOutput } from './formaModel.worker.js'

type CreateFormaModel = Extract<CameraAgentCommand, { type: 'createFormaModel' }>
type FormaModelResult = Extract<CameraAgentResult, { type: 'createFormaModel' }>

async function generateGlb(script: string, signal: AbortSignal): Promise<FormaModelOutput> {
  assertCameraAgentActive(signal)
  const worker = new Worker(new URL('./formaModel.worker.ts', import.meta.url), { type: 'module' })
  let cancel = () => {}
  try {
    return await new Promise<FormaModelOutput>((resolve, reject) => {
      cancel = () => reject(new CameraAgentError('ABORTED'))
      signal.addEventListener('abort', cancel, { once: true })
      worker.onmessage = ({ data }: MessageEvent<FormaModelOutput>) => resolve(data)
      worker.onerror = () => resolve({ error: 'The Forma modeling worker could not run.' })
      worker.postMessage(script)
    })
  } finally {
    signal.removeEventListener('abort', cancel)
    worker.terminate()
  }
}

export async function createCameraFormaModel(
  api: CameraStudioApi, library: WritableLibrarySource, command: CreateFormaModel, signal: AbortSignal,
): Promise<FormaModelResult> {
  const { sceneId, expectedRevision, name, script, position } = command
  async function checkRevision() {
    const { revision } = await api.scene.getSnapshot()
    assertCameraAgentActive(signal)
    if (revision !== expectedRevision) throw new CameraAgentError('REVISION_CONFLICT')
  }

  await checkRevision()
  const model = await generateGlb(script, signal)
  if ('error' in model) {
    return { type: command.type, sceneId, error: { code: 'FORMA_MODEL_FAILED', message: model.error } }
  }

  const digest = await crypto.subtle.digest('SHA-256', model.glb)
  const contentHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  const existing = (await library.listEntries('model')).find((entry) => entry.kind === 'model' && entry.blobId === contentHash)
  await checkRevision()
  const assetId = existing?.id ?? createId('lib')
  if (!existing) {
    const blobId = await library.putBlob(new Blob([model.glb], { type: 'model/gltf-binary' }), { signal })
    assertCameraAgentActive(signal)
    await library.putEntry({
      id: assetId, kind: 'model', name, rig: 'static', blobId, contentHash,
      boneCount: 0, vertexCount: model.vertexCount, createdAt: Date.now(),
    })
  }

  assertCameraAgentActive(signal)
  const placement = await editCameraStage(api, {
    type: 'editStage', sceneId, expectedRevision, operation: { type: 'placeModel', assetId, position },
  }, signal, () => {})
  if (placement.type !== 'editStage' || placement.operation.type !== 'placeModel') {
    throw new CameraAgentError('COMMAND_FAILED')
  }
  return { type: command.type, sceneId, assetId, objectId: placement.operation.objectId, revision: placement.revision }
}
