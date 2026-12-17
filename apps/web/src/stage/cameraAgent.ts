import { withModelingAccess } from './modelingAccess.js'
import { characterPathClipProgress, parseCharacterPathTimeline } from '@camera-sdk/characterPaths/timeline.js'
import type { WorkbenchApi, WorkbenchHandle } from '@dreamerbird/workbench'
import { PerspectiveCamera, Vector3 } from 'three'
import { CameraAgentError, parseCameraAgentResult, type CameraAgentResult } from '@dreamloom/script-core'
import type { CameraPreviewView } from '@dreamloom/script-core/camera-agent'
import type { CameraAgentRequest, CameraIpc } from '../../../desktop/src/camera-protocol.js'
import { assertCameraAgentActive, renderCameraExport, type CameraExportCommand } from './desktopCamera.js'
import type { StagePreviewCamera } from './cameraPreviewRenderer.js'
import { editCameraStage, listCameraStageResources, waitForMountedStageObject } from './cameraStageAgent.js'
import { describeDefaultPose } from './cameraStagePose.js'
import { readStageObjectNames } from './stageObjectNames.js'

type CameraScene = { dramaId: string; sceneId: string; name: string }
type CommandHandler = (request: CameraAgentRequest, signal: AbortSignal) => Promise<CameraAgentResult>

type CameraPreviewResult = Extract<CameraAgentResult, { type: 'previewFrames' }>
export type CameraAgentView = {
  cameraId?: `camera:${string}`
  timeSeconds: number
  previewView?: CameraPreviewView
  sampleObjects?(timeSeconds: number, signal: AbortSignal): Promise<Awaited<ReturnType<WorkbenchApi['scene']['getSnapshot']>>['objects']>
  preview?(camera: StagePreviewCamera, timesMs: number[], signal: AbortSignal): Promise<CameraPreviewResult['frames']>
  export?(command: CameraExportCommand, signal: AbortSignal): ReturnType<typeof renderCameraExport>
}

const defaultPreviewView = { position: { x: 4, y: 3, z: 6 }, target: { x: 0, y: 1, z: 0 } }

function stageObjectLabel(name: string, sceneName: string): string {
  const original = name.trim()
  const scene = sceneName.trim()
  const withoutScene = scene && original.toLowerCase().startsWith(scene.toLowerCase())
    ? original.slice(scene.length).match(/^\s*[_:：/／·—–-]+\s*(\S.*)$/u)?.[1] ?? original
    : original
  return withoutScene.split(/／|\s+\/\s+/u).at(-1)?.trim() || original
}

export function sequenceCameraAgentCommands(execute: CommandHandler): CommandHandler {
  let mutations = Promise.resolve()
  return (request, signal) => {
    const pending = mutations.then(() => {
      assertCameraAgentActive(signal)
      return execute(request, signal)
    })
    const { type } = request.command
    // A second edit waits for the first to finish. Exports can wait in a native dialog.
    if (type === 'inspectContext' || type === 'inspectModel' || type === 'validatePipe' || type === 'inspect' || type === 'listResources' || type === 'getAction' || type === 'getCameraPath' || type === 'measureSeatContact' || type === 'previewFrames' || type === 'editStage' ||
        type === 'createCamera' || type === 'updateCamera' || type === 'activateCamera') {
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
export async function waitForCameraModels(api: WorkbenchApi, signal: AbortSignal, cameraId?: string) {
  const deadline = performance.now() + 15_000
  while (true) {
    assertCameraAgentActive(signal)
    const { objects } = await api.scene.getSnapshot()
    const models = objects.filter(({ kind }) => kind === 'model')
    if (models.every(({ mounted }) => mounted) && (!cameraId || objects.some(({ id, mounted }) => id === cameraId && mounted))) {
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
  editor: Pick<WorkbenchHandle, 'api' | 'getCommittedSceneState'> & { sceneProps: Pick<WorkbenchHandle['sceneProps'], 'project'> },
  scene: CameraScene,
  request: CameraAgentRequest,
  saveExport: CameraIpc['saveAgentExport'],
  signal: AbortSignal,
  view: CameraAgentView,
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
  const { project } = editor.sceneProps

  switch (command.type) {
    case 'openProductionStage':
    case 'openStage':
      throw new CameraAgentError('COMMAND_FAILED')
    case 'inspectContext': {
      const context = await api.context.inspect()
      const capabilities = () => api.modeling.capabilities()
      const { topologyOperations, readOnlyReason } = await (request.turnId
        ? withModelingAccess(project, signal, capabilities)
        : capabilities())
      assertCameraAgentActive(signal)
      return { type: command.type, sceneId, ...context, topologyOperations: [...topologyOperations], readOnlyReason }
    }
    case 'inspectModel': {
      const { revision, inputHash, stats, modifiers, topology } = await api.modeling.inspect({
        objectId: command.objectId, ...(command.topology && { topology: true }),
      })
      const { offset = 0, limit = 64 } = command
      const mesh = topology?.mesh
      assertCameraAgentActive(signal)
      return { type: command.type, sceneId, objectId: command.objectId, revision, inputHash, stats,
        ...(mesh && topology && { topology: {
          generation: mesh.generation, offset, diagnostics: topology.diagnostics,
          totals: { vertices: mesh.vertices.length, edges: mesh.edges.length, faces: mesh.faces.length },
          vertices: mesh.vertices.slice(offset, offset + limit).map(({ id, position }) => ({ id, position })),
          edges: mesh.edges.slice(offset, offset + limit).map(({ id, vertices }) => ({ id, vertices })),
          faces: mesh.faces.slice(offset, offset + limit).map(({ id, vertices }) => ({ id, vertices })),
        } }),
        modifiers: modifiers.map(({ id, kind, enabled, code }) => ({
          id, kind, enabled, ...(typeof code === 'string' && { code }),
        })) }
    }
    case 'validatePipe': {
      const validate = () => api.pipe.validate({ script: command.script })
      const plan = await (request.turnId ? withModelingAccess(project, signal, validate) : validate()).catch((error: unknown) => {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'INVALID_STATE') {
          throw new CameraAgentError('CONTEXT_CHANGED')
        }
        throw error
      })
      assertCameraAgentActive(signal)
      return { type: command.type, sceneId, ...plan }
    }
    case 'inspect': {
      const [snapshot, selection, sequence, collections] = await Promise.all([
        api.scene.getSnapshot(),
        api.selection.get(),
        api.sequence.getState(),
        api.collections?.list(),
      ])
      const { revision } = snapshot
      const timeSeconds = Math.min(view.timeSeconds, sequence.length)
      const objects = view.sampleObjects && (sequence.playing || Math.abs(timeSeconds - sequence.position) > 1e-6)
        ? await view.sampleObjects(timeSeconds, signal)
        : snapshot.objects
      assertCameraAgentActive(signal)
      const names = readStageObjectNames(project)
      const cameras = objects.flatMap(({ kind, id, key, name, props }) => {
        if (kind !== 'camera' || !isCameraId(id)) return []
        const position = readVector(props?.position)
        const rotation = readVector(props?.rotation)
        return [{
          objectId: id,
          // Older Camera Studio projects store the name under a matching folder.
          label: (names.get(key) ?? name ?? key.replace(/ \/ Camera$/, '')).slice(0, 255),
          ...(position && { position }),
          ...(rotation && { rotation }),
        }]
      })
      const activeCameraId = cameras.find(({ objectId }) => objectId === view.cameraId)?.objectId ?? null
      const stageObjects = objects.flatMap(({ id, kind, key, name, mounted, props }) => {
        if (kind === 'camera') return []
        const position = readVector(props?.position)
        const rotation = readVector(props?.rotation)
        const scale = readVector(props?.scale)
        const animationAssetId = props?.animation
        const defaultPose = kind === 'model' ? describeDefaultPose(props?.defaultPose) : undefined
        const raw = props?.characterPathClips
        const timeline = typeof raw === 'string' ? parseCharacterPathTimeline(raw) : undefined
        const timeMs = timeSeconds * 1000
        const clip = timeline?.kind === 'clips'
          ? [...timeline.document.clips].reverse().find((entry) => entry.startMs <= timeMs)
          : undefined
        const pathBinding = timeline?.kind === 'clips' ? clip?.pathId : props?.characterPathId
        const progress = clip ? characterPathClipProgress(clip, timeMs) : props?.characterPathProgress
        return [{
          objectId: id, kind, label: (names.get(key) ?? name ?? (kind === 'model' ? stageObjectLabel(key, scene.name) : key)).slice(0, 255), mounted,
          ...(position && { position }), ...(rotation && { rotation }), ...(scale && { scale }),
          ...(typeof animationAssetId === 'string' && animationAssetId.length > 0 && { animationAssetId }),
          ...(defaultPose && { defaultPose }),
          ...(typeof pathBinding === 'string' && pathBinding.length > 0 &&
            typeof progress === 'number' && progress >= 0 && progress <= 100 && { pathProgress: progress }),
        }]
      })
      return {
        type: command.type, sceneId, name: scene.name, revision, cameras,
        activeCameraId, objects: stageObjects,
        ...(collections && { groups: collections.map(({ id: groupId, name, objectIds }) => ({ groupId, name: name.slice(0, 255), objectIds })) }),
        selectedObjectIds: selection.objectIds,
        timeline: { durationSeconds: sequence.length, positionSeconds: timeSeconds },
      }
    }
    case 'listResources': {
      const result = await listCameraStageResources(api, command, editor.getCommittedSceneState, signal)
      assertCameraAgentActive(signal)
      return result
    }
    case 'getAction': {
      const { objectId, clipId, channel, timeMs } = command
      await waitForMountedStageObject(api, objectId, signal)
      const details = await api.actions.get({ objectId, stripId: clipId,
        ...(channel !== undefined ? { channel, ...(timeMs !== undefined && { timeMs }) } : {}) })
      assertCameraAgentActive(signal)
      const { stripId: _stripId, ...action } = details
      return parseCameraAgentResult({ type: command.type, sceneId, objectId, clipId, ...action })
    }
    case 'getCameraPath': {
      const { objectId } = command
      await waitForMountedStageObject(api, objectId, signal)
      const state = await api.cameras.getPath({ objectId })
      assertCameraAgentActive(signal)
      return { type: command.type, sceneId, objectId, ...state }
    }
    case 'measureSeatContact': {
      const { characterId, seatId } = command
      await Promise.all([waitForMountedStageObject(api, characterId, signal), waitForMountedStageObject(api, seatId, signal)])
      const timeline = await api.sequence.getState()
      const timeSeconds = command.timeSeconds ?? timeline.position
      if (timeline.playing || timeSeconds > timeline.length) throw new CameraAgentError('INVALID_STAGE_EDIT')
      const changed = Math.abs(timeSeconds - timeline.position) > 1e-6
      try {
        if (changed) {
          await api.sequence.seek({ position: timeSeconds })
        }
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
        assertCameraAgentActive(signal)
        const contact = await api.geometry.measureSeatContact({ characterId, seatId })
        assertCameraAgentActive(signal)
        return { type: command.type, sceneId, characterId, seatId, timeSeconds, ...contact }
      } finally {
        if (changed) await api.sequence.seek({ position: timeline.position })
      }
    }
    case 'editStage': {
      const { operation } = command
      const namedPlacement = (operation.type === 'placeModel' || operation.type === 'placePrimitive') && operation.name
      const edit = () => editCameraStage(api, project, namedPlacement ? {
        ...command, operation: { ...operation, name: stageObjectLabel(namedPlacement, scene.name) },
      } : command, signal, (position) => { view.timeSeconds = position }, editor.getCommittedSceneState)
      const needsLease = request.turnId && (operation.type === 'executePipe' ||
        operation.type === 'createMesh' || operation.type === 'editMeshes' || operation.type === 'editTopology' ||
        operation.type === 'editModifiers' || operation.type === 'bakeModel')
      const result = await (needsLease ? withModelingAccess(project, signal, edit) : edit())
      if (operation.type === 'deleteObject' && operation.objectId === view.cameraId) delete view.cameraId
      return result
    }
    case 'createCamera': {
      const transform = command.transform ?? (() => {
        const { position, target } = view.previewView ?? defaultPreviewView
        const camera = new PerspectiveCamera()
        camera.position.set(position.x, position.y, position.z)
        camera.lookAt(new Vector3(target.x, target.y, target.z))
        const { x, y, z } = camera.rotation
        return { position, rotation: { x, y, z } }
      })()
      const { objectId, revision } = await api.cameras.create({ transform })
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
      const snapshot = await api.scene.getSnapshot()
      assertCameraAgentActive(signal)
      if (!snapshot.objects.some(({ id, kind }) => id === objectId && kind === 'camera')) {
        throw new CameraAgentError('STAGE_OBJECT_UNAVAILABLE')
      }
      view.cameraId = objectId
      return { type: command.type, sceneId, objectId }
    }
    case 'previewFrames': {
      const { length } = await api.sequence.getState()
      const timesMs = command.timesMs ?? [Math.min(view.timeSeconds, length) * 1000]
      const cameraId = command.cameraId ?? (command.view || command.observe ? undefined : view.cameraId) ?? null
      if (!view.preview || timesMs.some((time) => time > length * 1000 + 1e-6)) {
        throw new CameraAgentError('PREVIEW_UNAVAILABLE')
      }
      const camera = command.observe ? { observe: command.observe, ...(command.quality && { quality: command.quality }) } : cameraId
        ? { key: cameraId.slice('camera:'.length) }
        : { view: command.view ?? view.previewView ?? defaultPreviewView }
      try {
        const frames = await view.preview(camera, timesMs, signal)
        assertCameraAgentActive(signal)
        if (command.view) {
          view.previewView = command.view
          delete view.cameraId
        }
        return { type: command.type, sceneId, cameraId, frames }
      } catch {
        assertCameraAgentActive(signal)
        throw new CameraAgentError('PREVIEW_UNAVAILABLE')
      }
    }
    case 'exportStill':
    case 'exportVideo': {
      const { output } = command
      const cameraId = command.cameraId ?? view.cameraId
      if (command.rollId && !view.export) await waitForCameraModels(api, signal)
      const options = { ...(cameraId && { cameraId }), ...(output && { output }) }
      const exportCommand: CameraExportCommand = command.type === 'exportStill'
        ? { type: 'captureStill', args: { ...options, timeMs: command.timeMs ?? view.timeSeconds * 1000 } }
        : { type: 'startVideo', args: {
          ...options,
          ...(command.range && { range: command.range }),
          ...(command.fps !== undefined && { fps: command.fps }),
        } }
      const { blob, kind, fileName, mimeType } = await (view.export
        ? view.export(exportCommand, signal)
        : renderCameraExport(editor, exportCommand, signal))
      const data = await blob.arrayBuffer()
      assertCameraAgentActive(signal)
      const saved = await saveExport(request.id, { projectId: `stage:${sceneId}`, kind, fileName, mimeType, data })
      assertCameraAgentActive(signal)
      return { type: command.type, sceneId, ...saved }
    }
  }
}
