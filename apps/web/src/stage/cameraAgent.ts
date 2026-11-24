import type { CameraStudioDesktop } from '@dreamerbird/camera-studio'
import { CameraAgentError, type CameraAgentResult } from '@dreamloom/script-core'
import type { CameraAgentRequest, CameraIpc } from '../../../desktop/src/camera-protocol.js'
import { assertCameraAgentActive, renderCameraExport } from './desktopCamera.js'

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
    // Camera creation assigns a key from the rendered scene. A second edit
    // waits for the first to finish, and exports can wait in a native dialog.
    if (type === 'createCamera' || type === 'updateCamera' || type === 'activateCamera') {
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
    case 'inspect': {
      const [{ revision, objects }, { activeCameraKey }] = await Promise.all([
        api.scene.getSnapshot(),
        api.view.getState(),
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
      return {
        type: command.type, sceneId, name: scene.name, revision, cameras,
        activeCameraId,
      }
    }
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
    case 'exportStill':
    case 'exportVideo': {
      const { cameraId, output } = command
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
      return saved.status === 'saved'
        ? { type: command.type, sceneId, status: saved.status, fileName: saved.fileName }
        : { type: command.type, sceneId, status: saved.status }
    }
  }
}
