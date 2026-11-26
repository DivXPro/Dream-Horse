import type { CameraStudioApi, CameraStudioDesktop } from '@dreamerbird/camera-studio'
import { CameraAgentError, type CameraAgentResult } from '@dreamloom/script-core'
import type { CameraAgentRequest, CameraIpc } from '../../../desktop/src/camera-protocol.js'
import { assertCameraAgentActive, renderCameraExport } from './desktopCamera.js'
import { renderCameraPreviewFrame } from './cameraPreviewRenderer.js'
import { editCameraStage, listCameraStageResources } from './cameraStageAgent.js'

type CameraScene = { dramaId: string; sceneId: string; name: string }
type CommandHandler = (request: CameraAgentRequest, signal: AbortSignal) => Promise<CameraAgentResult>

export function sequenceCameraAgentCommands(execute: CommandHandler): CommandHandler {
  let mutations = Promise.resolve()
  return (request, signal) => {
    const pending = mutations.then(() => {
      assertCameraAgentActive(signal)
      return execute(request, signal)
    })
    const { type } = request.command
    // A second edit waits for the first to finish. Exports can wait in a native dialog.
    if (type === 'previewFrames' || type === 'editStage' || type === 'createCamera' || type === 'updateCamera' || type === 'activateCamera') {
      mutations = pending.then(() => {}, () => {})
    }
    return pending
  }
}

function isCameraId(id: string): id is `camera:${string}` {
  return id.startsWith('camera:') && id.length > 'camera:'.length
}

function readVector(value: unknown) {
  if (!value || typeof value !== 'object') return undefined
  const { x, y, z } = value as Record<string, unknown>
  if (typeof x === 'number' && Number.isFinite(x) &&
      typeof y === 'number' && Number.isFinite(y) &&
      typeof z === 'number' && Number.isFinite(z)) {
    return { x, y, z }
  }
}

// The desktop SDK exposes the scene API before restored model meshes are mounted.
async function waitForCameraModels(api: CameraStudioApi, signal: AbortSignal) {
  const deadline = performance.now() + 15_000
  while (true) {
    assertCameraAgentActive(signal)
    const { objects } = await api.scene.getSnapshot()
    const models = objects.filter(({ kind }) => kind === 'model')
    if (models.every(({ mounted }) => mounted)) {
      const statuses = await Promise.all(models
        .filter(({ props }) => typeof props?.animation === 'string' && props.animation.length > 0)
        .map(({ id }) => api.animations.getStatus({ objectId: id })))
      assertCameraAgentActive(signal)
      if (statuses.some(({ error }) => error)) throw new CameraAgentError('EDITOR_UNAVAILABLE')
      if (statuses.every(({ loaded }) => loaded)) return
    }
    if (performance.now() >= deadline) throw new CameraAgentError('EDITOR_UNAVAILABLE')
    await new Promise((resolve) => setTimeout(resolve, 80))
  }
}

export async function runCameraAgentCommand(
  editor: Pick<CameraStudioDesktop, 'api'>,
  scene: CameraScene,
  request: CameraAgentRequest,
  saveExport: CameraIpc['saveAgentExport'],
  signal: AbortSignal,
): Promise<CameraAgentResult> {
  const { command } = request
  const { sceneId } = scene
  if (request.dramaId !== scene.dramaId || request.sceneId !== sceneId ||
      (command.sceneId !== undefined && command.sceneId !== sceneId)) {
    throw new CameraAgentError('SCENE_MISMATCH')
  }
  assertCameraAgentActive(signal)
  const api = editor.api
  if (!api) throw new CameraAgentError('EDITOR_UNAVAILABLE')

  switch (command.type) {
    case 'openProductionStage':
      throw new CameraAgentError('COMMAND_FAILED')
    case 'inspect': {
      const [{ revision, objects }, { activeCameraKey }, selection, sequence] = await Promise.all([
        api.scene.getSnapshot(),
        api.view.getState(),
        api.selection.get(),
        api.sequence.getState(),
      ])
      assertCameraAgentActive(signal)
      const cameras = objects.flatMap(({ kind, id, key, props }) => {
        if (kind !== 'camera' || !isCameraId(id)) return []
        const position = readVector(props?.position)
        const rotation = readVector(props?.rotation)
        return [{
          objectId: id,
          // Older Camera Studio projects store the name under a matching folder.
          label: key.replace(/ \/ Camera$/, ''),
          ...(position && { position }),
          ...(rotation && { rotation }),
        }]
      })
      const activeCameraId = activeCameraKey === null
        ? null
        : cameras.find(({ objectId }) => objectId === `camera:${activeCameraKey}`)?.objectId ?? null
      const stageObjects = objects.flatMap(({ id, kind, key, mounted, props }) => {
        if (kind === 'camera') return []
        const position = readVector(props?.position)
        const rotation = readVector(props?.rotation)
        const scale = readVector(props?.scale)
        const animationAssetId = props?.animation
        const pathBinding = props?.characterPathId
        const progress = props?.characterPathProgress
        return [{
          objectId: id, kind, label: key.slice(0, 255), mounted,
          ...(position && { position }), ...(rotation && { rotation }), ...(scale && { scale }),
          ...(typeof animationAssetId === 'string' && animationAssetId.length > 0 && { animationAssetId }),
          ...(typeof pathBinding === 'string' && pathBinding.length > 0 &&
            typeof progress === 'number' && progress >= 0 && progress <= 100 && { pathProgress: progress }),
        }]
      })
      return {
        type: command.type, sceneId, name: scene.name, revision, cameras,
        activeCameraId, objects: stageObjects,
        selectedObjectIds: selection.objectIds,
        timeline: { durationSeconds: sequence.length, positionSeconds: sequence.position },
      }
    }
    case 'listResources': {
      const result = await listCameraStageResources(api, command)
      assertCameraAgentActive(signal)
      return result
    }
    case 'editStage':
      return editCameraStage(api, command, signal)
    case 'createCamera': {
      const { objectId, revision } = await api.cameras.create(command.transform
        ? { transform: command.transform }
        : { fromCurrentView: true })
      assertCameraAgentActive(signal)
      if (!isCameraId(objectId)) throw new CameraAgentError('COMMAND_FAILED')
      return { type: command.type, sceneId, objectId, revision }
    }
    case 'updateCamera': {
      const { objectId, position, rotation, expectedRevision } = command
      // The SDK expects world coordinates and XYZ Euler angles in radians.
      const props = { ...(position && { position }), ...(rotation && { rotation }) }
      const { revision } = await api.objects.update({
        objectId,
        props,
        ...(expectedRevision !== undefined && { expectedRevision }),
      }).catch((cause: unknown) => {
        assertCameraAgentActive(signal)
        // Context bridge can strip custom fields; the shared error also carries its code in the message.
        if (cause && typeof cause === 'object' && 'code' in cause && cause.code === 'REVISION_CONFLICT') {
          throw new CameraAgentError('REVISION_CONFLICT')
        }
        throw cause
      })
      assertCameraAgentActive(signal)
      return { type: command.type, sceneId, objectId, revision }
    }
    case 'activateCamera': {
      const { objectId } = command
      await api.cameras.setActive({ objectId })
      const cameraKey = objectId.slice('camera:'.length)
      const deadline = performance.now() + 1_000
      // setActive schedules React state. Wait for the key used by implicit
      // still/video capture to reflect the request before releasing the queue.
      while (true) {
        assertCameraAgentActive(signal)
        const { activeCameraKey } = await api.view.getState()
        assertCameraAgentActive(signal)
        if (activeCameraKey === cameraKey) return { type: command.type, sceneId, objectId }
        if (performance.now() >= deadline) throw new CameraAgentError('COMMAND_FAILED')
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
    }
    case 'previewFrames': {
      const { length, position } = await api.sequence.getState()
      const timesMs = command.timesMs ?? [position * 1000]
      const { activeCameraKey } = await api.view.getState()
      const originalCameraId = activeCameraKey ? `camera:${activeCameraKey}` as const : undefined
      const cameraId = command.cameraId ?? originalCameraId ?? ''
      const cameraKey = cameraId.slice('camera:'.length)
      if (!isCameraId(cameraId) || timesMs.some((time) => time > length * 1000 + 1e-6)) {
        throw new CameraAgentError('PREVIEW_UNAVAILABLE')
      }
      await waitForCameraModels(api, signal)
      const { revision } = await api.scene.getSnapshot()
      const frames = []
      try {
        for (const timeMs of timesMs) {
          assertCameraAgentActive(signal)
          frames.push(await renderCameraPreviewFrame(cameraKey, timeMs, signal))
        }
      } catch {
        assertCameraAgentActive(signal)
        throw new CameraAgentError('PREVIEW_UNAVAILABLE')
      } finally {
        if (originalCameraId && originalCameraId !== cameraId && editor.api === api) {
          try {
            const view = await api.view.getState()
            // Leave an intervening manual camera change alone.
            if (view.activeCameraKey === cameraKey) await api.cameras.setActive({ objectId: originalCameraId })
          } catch (error) {
            if (!signal.aborted && editor.api === api) throw error
          }
        }
      }
      const current = await api.scene.getSnapshot()
      assertCameraAgentActive(signal)
      if (current.revision !== revision) throw new CameraAgentError('REVISION_CONFLICT')
      return { type: command.type, sceneId, cameraId, frames }
    }
    case 'exportStill':
    case 'exportVideo': {
      const { cameraId, output } = command
      if (command.rollId) await waitForCameraModels(api, signal)
      const options = { ...(cameraId && { cameraId }), ...(output && { output }) }
      const { blob, kind, fileName, mimeType } = await renderCameraExport(editor, command.type === 'exportStill'
        ? { type: 'captureStill', args: { ...options, ...(command.timeMs !== undefined && { timeMs: command.timeMs }) } }
        : { type: 'startVideo', args: {
          ...options,
          ...(command.range && { range: command.range }),
          ...(command.fps !== undefined && { fps: command.fps }),
        } }, signal)
      const data = await blob.arrayBuffer()
      assertCameraAgentActive(signal)
      const saved = await saveExport(request.id, { projectId: `stage:${sceneId}`, kind, fileName, mimeType, data })
      assertCameraAgentActive(signal)
      return { type: command.type, sceneId, ...saved }
    }
  }
}
