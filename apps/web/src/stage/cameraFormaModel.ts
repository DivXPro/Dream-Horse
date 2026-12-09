import type { CameraStudioApi, WritableLibrarySource } from '@dreamerbird/camera-studio'
import type { IProject } from '@dreamerbird/core'
import { CameraAgentError, createId, type CameraAgentCommand, type CameraAgentResult } from '@dreamloom/script-core'
import type { FormaModelOutput } from '../../../desktop/src/camera-protocol.js'
import { editCameraStage } from './cameraStageAgent.js'
import { assertCameraAgentActive } from './desktopCamera.js'

type CreateFormaModel = Extract<CameraAgentCommand, { type: 'createFormaModel' }>
type FormaModelResult = Extract<CameraAgentResult, { type: 'createFormaModel' }>

export async function createCameraFormaModel(
  api: CameraStudioApi, project: IProject, library: WritableLibrarySource, command: CreateFormaModel, signal: AbortSignal,
  generateGlb: () => Promise<FormaModelOutput>,
): Promise<FormaModelResult> {
  const { sceneId, expectedRevision, name, position } = command
  async function checkRevision() {
    const { revision } = await api.scene.getSnapshot()
    assertCameraAgentActive(signal)
    if (revision !== expectedRevision) throw new CameraAgentError('REVISION_CONFLICT')
  }

  await checkRevision()
  const model = await generateGlb()
  assertCameraAgentActive(signal)
  if ('error' in model) {
    return { type: command.type, sceneId, error: { code: 'FORMA_MODEL_FAILED', message: model.error } }
  }

  const digest = await crypto.subtle.digest('SHA-256', model.glb)
  const contentHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  const matchingModels = (await library.listEntries('model')).filter((entry) => entry.kind === 'model' && entry.blobId === contentHash)
  const existing = matchingModels.find((entry) => entry.name === name)
  await checkRevision()
  const assetId = existing?.id ?? createId('lib')
  if (!existing) {
    const blobId = matchingModels.length > 0
      ? contentHash
      : await library.putBlob(new Blob([model.glb], { type: 'model/gltf-binary' }), { signal })
    assertCameraAgentActive(signal)
    await library.putEntry({
      id: assetId, kind: 'model', name, rig: 'static', blobId, contentHash,
      boneCount: 0, vertexCount: model.vertexCount, createdAt: Date.now(),
    })
  }

  assertCameraAgentActive(signal)
  const placement = await editCameraStage(api, project, {
    type: 'editStage', sceneId, expectedRevision, operation: { type: 'placeModel', assetId, position, name },
  }, signal, () => {})
  if (placement.type !== 'editStage' || placement.operation.type !== 'placeModel') {
    throw new CameraAgentError('COMMAND_FAILED')
  }
  return { type: command.type, sceneId, assetId, objectId: placement.operation.objectId, revision: placement.revision }
}
