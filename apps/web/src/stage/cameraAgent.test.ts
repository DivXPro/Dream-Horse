// @vitest-environment node

import type { CameraStudioApi } from '@dreamerbird/camera-studio'
import { expect, test, vi } from 'vitest'
import { runCameraAgentCommand, sequenceCameraAgentCommands } from './cameraAgent.js'
import { renderCameraPreviewFrame } from './cameraPreviewRenderer.js'
import type { CameraAgentRequest } from '../../../desktop/src/camera-protocol.js'

vi.mock('./cameraPreviewRenderer.js', () => ({ renderCameraPreviewFrame: vi.fn() }))

const scene = { dramaId: 'drama-a', sceneId: 'scene-a', name: 'The station' }

function setup(api: Partial<CameraStudioApi>) {
  const controller = new AbortController()
  const saveExport = vi.fn().mockResolvedValue({ status: 'saved', fileName: 'station-cut.png' })
  const dispatch = sequenceCameraAgentCommands((request, signal) =>
    runCameraAgentCommand({ api: api as CameraStudioApi }, scene, request, saveExport, signal),
  )
  let requestId = 8
  const execute = (command: CameraAgentRequest['command'], dramaId = scene.dramaId) =>
    dispatch({ id: ++requestId, dramaId, sceneId: scene.sceneId, command }, controller.signal)
  return { execute, saveExport, controller }
}

test('inspect projects selectable stage objects and timeline without exposing raw SDK properties', async () => {
  const { execute } = setup({
    scene: { getSnapshot: async () => ({
      revision: 7,
      objects: [
        {
          id: 'camera:Camera 2 / Camera', kind: 'camera', key: 'Camera 2 / Camera', mounted: true,
          props: { position: { x: 3, y: 6, z: 8, accidental: true }, rotation: { x: 0, y: -0.7, z: 0 }, dataUrl: 'private' },
        },
        { id: 'model:Train', kind: 'model', key: 'Train', mounted: true, props: { source: '/private/train.glb' } },
        { id: 'camera:Camera 3', kind: 'camera', key: 'Camera 3', mounted: false, props: null },
      ],
    }) },
    view: { getState: async () => ({ activeCameraKey: 'Camera 2 / Camera' }) } as CameraStudioApi['view'],
    selection: { get: async () => ({ objectIds: ['model:Train'] }), selectObject: vi.fn(), clear: vi.fn() },
    sequence: { getState: async () => ({ length: 10, position: 2, playing: false }) } as CameraStudioApi['sequence'],
  })

  await expect(execute({ type: 'inspect' })).resolves.toEqual({
    type: 'inspect',
    sceneId: 'scene-a',
    name: 'The station',
    revision: 7,
    activeCameraId: 'camera:Camera 2 / Camera',
    selectedObjectIds: ['model:Train'],
    objects: [{ objectId: 'model:Train', kind: 'model', label: 'Train', mounted: true }],
    timeline: { durationSeconds: 10, positionSeconds: 2 },
    cameras: [
      { objectId: 'camera:Camera 2 / Camera', label: 'Camera 2', position: { x: 3, y: 6, z: 8 }, rotation: { x: 0, y: -0.7, z: 0 } },
      { objectId: 'camera:Camera 3', label: 'Camera 3' },
    ],
  })
})

test('resource search finds named animation variants without returning storage metadata', async () => {
  const list = vi.fn(async () => [
    { kind: 'animation', id: 'walk-a', name: 'Locomotion', rig: 'humanoid', duration: 2,
      aliases: [{ id: 'alias-a', name: 'Walking' }], blobId: 'private' },
    { kind: 'animation', id: 'walk-b', name: 'Walk', rig: 'other', duration: 4 },
  ])
  const { execute } = setup({ assets: { list } as unknown as CameraStudioApi['assets'] })

  await expect(execute({ type: 'listResources', sceneId: scene.sceneId, kind: 'animation', query: 'walk', rig: 'humanoid' }))
    .resolves.toEqual({
      type: 'listResources', sceneId: scene.sceneId, kind: 'animation',
      entries: [{ id: 'walk-a', label: 'Locomotion', rig: 'humanoid', durationSeconds: 2 }],
    })
  expect(list).toHaveBeenCalledWith({ kind: 'animation' })
})

test('a character can follow a preset path with scoped progress keyframes and a library animation', async () => {
  const createPreset = vi.fn().mockResolvedValue({ pathId: 'path:Orbit', revision: 8, pointKeys: [] })
  const bind = vi.fn().mockResolvedValue({ revision: 9 })
  const get = vi.fn().mockResolvedValueOnce({ mounted: false }).mockResolvedValueOnce({ mounted: true })
  const set = vi.fn().mockResolvedValueOnce({ revision: 10 }).mockResolvedValueOnce({ revision: 11 })
  const apply = vi.fn().mockResolvedValue({ revision: 12 })
  const { execute } = setup({
    paths: { createPreset } as unknown as CameraStudioApi['paths'],
    objects: { get } as unknown as CameraStudioApi['objects'],
    characterPaths: { bind, unbind: vi.fn(), get: async () => ({ status: 'active', pathId: 'path:Orbit', orient: true, progress: 0 }) },
    keyframes: { set } as unknown as CameraStudioApi['keyframes'],
    sequence: { getState: async () => ({ length: 10, position: 0, playing: false }) } as CameraStudioApi['sequence'],
    animations: { apply } as unknown as CameraStudioApi['animations'],
  })
  const objectId = 'model:Actor'
  const pathId = 'path:Orbit'
  const base = { type: 'editStage', sceneId: scene.sceneId } as const

  await expect(execute({ ...base, expectedRevision: 7, operation: { type: 'createPath', preset: 'circle' } }))
    .resolves.toMatchObject({ operation: { type: 'createPath', pathId }, revision: 8 })
  await expect(execute({ ...base, expectedRevision: 8, operation: { type: 'bindPath', objectId, pathId, orient: true } }))
    .resolves.toMatchObject({ operation: { type: 'bindPath', objectId, pathId }, revision: 9 })
  await expect(execute({ ...base, expectedRevision: 9, operation: { type: 'setPathKeyframe', objectId, timeSeconds: 0, progress: 0 } }))
    .resolves.toMatchObject({ revision: 10 })
  await expect(execute({ ...base, expectedRevision: 10, operation: { type: 'setPathKeyframe', objectId, timeSeconds: 6, progress: 100 } }))
    .resolves.toMatchObject({ revision: 11 })
  await expect(execute({ ...base, expectedRevision: 11, operation: { type: 'applyAnimation', objectId, assetId: 'walk-a' } }))
    .resolves.toMatchObject({ revision: 12 })

  expect(createPreset).toHaveBeenCalledWith({ preset: 'circle', expectedRevision: 7 })
  expect(get).toHaveBeenCalledTimes(2)
  expect(get).toHaveBeenLastCalledWith({ objectId: pathId })
  expect(bind).toHaveBeenCalledWith({ objectId, pathId, orient: true, expectedRevision: 8 })
  expect(set).toHaveBeenNthCalledWith(1, { objectId, propPath: ['characterPathProgress'], at: 0, value: 0, expectedRevision: 9 })
  expect(set).toHaveBeenNthCalledWith(2, { objectId, propPath: ['characterPathProgress'], at: 6, value: 100, expectedRevision: 10 })
  expect(apply).toHaveBeenCalledWith({ objectId, assetId: 'walk-a', expectedRevision: 11 })
})

test('the chat can return the playhead to the start of an edited animation', async () => {
  const seek = vi.fn(async ({ position }: { position: number }) => ({ length: 10, position, playing: false }))
  const { execute } = setup({
    scene: { getSnapshot: async () => ({ revision: 12, objects: [] }) },
    sequence: { seek, getState: async () => ({ length: 10, position: 6, playing: false }) } as unknown as CameraStudioApi['sequence'],
  })
  const command = {
    type: 'editStage', sceneId: scene.sceneId, expectedRevision: 12,
    operation: { type: 'seekTimeline', timeSeconds: 0 },
  } as const

  await expect(execute({ ...command, expectedRevision: 11 })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' })
  expect(seek).not.toHaveBeenCalled()
  await expect(execute(command)).resolves.toMatchObject({ revision: 12, operation: command.operation })
  expect(seek).toHaveBeenCalledExactlyOnceWith({ position: 0 })
})

test('a request for a different scene or drama is refused before calling the public API', async () => {
  const getSnapshot = vi.fn()
  const { execute } = setup({ scene: { getSnapshot } })

  await expect(execute({ type: 'inspect', sceneId: 'scene-b' })).rejects.toMatchObject({ code: 'SCENE_MISMATCH' })
  await expect(execute({ type: 'inspect' }, 'drama-b')).rejects.toMatchObject({ code: 'SCENE_MISMATCH' })
  expect(getSnapshot).not.toHaveBeenCalled()
})

test('preview samples in memory and restores the active camera after inspecting another angle', async () => {
  let activeCameraKey = 'Main'
  const restoreCamera = vi.fn()
  const data = new ArrayBuffer(42)
  vi.mocked(renderCameraPreviewFrame).mockImplementation(async (key, timeMs) => {
    activeCameraKey = key
    return { timeMs, data }
  })
  const { execute, saveExport, controller } = setup({
    scene: { getSnapshot: async () => ({ revision: 7, objects: [] }) },
    view: { getState: async () => ({ activeCameraKey }) } as CameraStudioApi['view'],
    cameras: { setActive: restoreCamera } as unknown as CameraStudioApi['cameras'],
    sequence: { getState: async () => ({ length: 10, position: 2, playing: false }) } as CameraStudioApi['sequence'],
  })

  await expect(execute({ type: 'previewFrames', sceneId: scene.sceneId, cameraId: 'camera:Side', timesMs: [0, 750] }))
    .resolves.toEqual({ type: 'previewFrames', sceneId: scene.sceneId, cameraId: 'camera:Side', frames: [{ timeMs: 0, data }, { timeMs: 750, data }] })
  expect(renderCameraPreviewFrame).toHaveBeenLastCalledWith('Side', 750, controller.signal)
  expect(restoreCamera).toHaveBeenCalledExactlyOnceWith({ objectId: 'camera:Main' })
  expect(saveExport).not.toHaveBeenCalled()
})

test('camera creation without a transform uses the director view', async () => {
  const create = vi.fn().mockResolvedValue({ objectId: 'camera:Shot Camera', revision: 8, extra: 'private' })
  const { execute } = setup({ cameras: { create } as unknown as CameraStudioApi['cameras'] })

  await expect(execute({ type: 'createCamera', sceneId: scene.sceneId })).resolves.toEqual({
    type: 'createCamera', sceneId: scene.sceneId, objectId: 'camera:Shot Camera', revision: 8,
  })
  expect(create).toHaveBeenCalledWith({ fromCurrentView: true })
})

test('camera changes run in order while an export waits in the native save dialog', async () => {
  let finishFirstCreation!: () => void
  const firstCreation = new Promise<void>((resolve) => { finishFirstCreation = resolve })
  let finishSave!: () => void
  const pendingSave = new Promise<void>((resolve) => { finishSave = resolve })
  const started: string[] = []
  let cameraCount = 0
  const create = vi.fn(async () => {
    started.push('create')
    const nextNumber = cameraCount + 1
    if (nextNumber === 1) await firstCreation
    cameraCount = nextNumber
    return { objectId: `camera:Shot Camera ${nextNumber}`, revision: nextNumber }
  })
  const captureStill = vi.fn(async () => {
    started.push('capture')
    return { jobId: 'still' }
  })
  const { execute, saveExport } = setup({
    cameras: { create } as unknown as CameraStudioApi['cameras'],
    exports: { captureStill } as unknown as CameraStudioApi['exports'],
    jobs: {
      cancel: vi.fn(),
      get: async () => ({
        jobId: 'still', kind: 'still', state: 'succeeded', progress: 1, phase: 'loaded', cancelable: false,
        result: { blob: new Blob(['png']), fileName: 'suggested.png', mimeType: 'image/png' },
      }),
    },
  })
  saveExport.mockImplementation(async () => {
    await pendingSave
    return { status: 'saved', fileName: 'station-cut.png' }
  })

  const first = execute({ type: 'createCamera', sceneId: scene.sceneId })
  const output = execute({ type: 'exportStill', sceneId: scene.sceneId })
  const second = execute({ type: 'createCamera', sceneId: scene.sceneId })
  try {
    await Promise.resolve()
    expect(started).toEqual(['create'])
    finishFirstCreation()
    await expect(first).resolves.toMatchObject({ objectId: 'camera:Shot Camera 1' })
    await expect(second).resolves.toMatchObject({ objectId: 'camera:Shot Camera 2' })
    expect(started).toEqual(['create', 'capture', 'create'])
  } finally {
    finishFirstCreation()
    finishSave()
    await Promise.allSettled([first, output, second])
  }
})

test('camera activation completes after the view reflects the new camera', async () => {
  const setActive = vi.fn().mockResolvedValue(undefined)
  const getState = vi.fn()
    .mockResolvedValueOnce({ activeCameraKey: 'Shot Camera' })
    .mockResolvedValue({ activeCameraKey: 'Shot Camera 2' })
  const { execute } = setup({
    cameras: { setActive } as unknown as CameraStudioApi['cameras'],
    view: { getState } as unknown as CameraStudioApi['view'],
  })

  await expect(execute({ type: 'activateCamera', sceneId: scene.sceneId, objectId: 'camera:Shot Camera 2' }))
    .resolves.toEqual({ type: 'activateCamera', sceneId: scene.sceneId, objectId: 'camera:Shot Camera 2' })
  expect(getState).toHaveBeenCalledTimes(2)
})

test('camera updates forward only requested transform axes and expected revision', async () => {
  const update = vi.fn().mockResolvedValue({ revision: 10 })
  const { execute } = setup({ objects: { update } as unknown as CameraStudioApi['objects'] })

  await expect(execute({
    type: 'updateCamera', sceneId: scene.sceneId,
    objectId: 'camera:Shot Camera', rotation: { x: -1, y: 0, z: 1 }, expectedRevision: 9,
  })).resolves.toEqual({
    type: 'updateCamera', sceneId: scene.sceneId, objectId: 'camera:Shot Camera', revision: 10,
  })
  expect(update).toHaveBeenCalledWith({
    objectId: 'camera:Shot Camera', props: { rotation: { x: -1, y: 0, z: 1 } }, expectedRevision: 9,
  })
})

test('revision conflicts keep their error code across the preload boundary', async () => {
  const update = vi.fn().mockRejectedValue(Object.assign(new Error('revision changed'), { code: 'REVISION_CONFLICT' }))
  const { execute } = setup({ objects: { update } as unknown as CameraStudioApi['objects'] })

  await expect(execute({
    type: 'updateCamera', sceneId: scene.sceneId,
    objectId: 'camera:Shot Camera', position: { x: 0, y: 0, z: 0 }, expectedRevision: 9,
  })).rejects.toMatchObject({ message: 'REVISION_CONFLICT', code: 'REVISION_CONFLICT' })
})

test('the agent receives the final native save name without file bytes', async () => {
  const captureStill = vi.fn().mockResolvedValue({ jobId: 'still' })
  const blob = new Blob(['png'], { type: 'image/png' })
  const { execute, saveExport } = setup({
    exports: { captureStill } as unknown as CameraStudioApi['exports'],
    jobs: {
      cancel: vi.fn(),
      get: async () => ({
        jobId: 'still', kind: 'still', state: 'succeeded', progress: 1, phase: 'loaded', cancelable: false,
        result: { blob, fileName: 'suggested.png', mimeType: 'image/png' },
      }),
    },
  })

  await expect(execute({ type: 'exportStill', sceneId: scene.sceneId, cameraId: 'camera:Shot Camera', timeMs: 0 }))
    .resolves.toEqual({ type: 'exportStill', sceneId: scene.sceneId, status: 'saved', fileName: 'station-cut.png' })
  expect(captureStill).toHaveBeenCalledWith({ cameraId: 'camera:Shot Camera', timeMs: 0 })
  expect(saveExport).toHaveBeenCalledWith(9, {
    projectId: 'stage:scene-a', kind: 'image', fileName: 'suggested.png', mimeType: 'image/png',
    data: await blob.arrayBuffer(),
  })
})

test('production stills wait for placed models and their animations to load', async () => {
  const character = { id: 'model:Farmhand', kind: 'model', key: 'Farmhand' } as const
  const mounted = { ...character, mounted: true, props: { animation: 'seed-animation-watering' } }
  const getSnapshot = vi.fn()
    .mockResolvedValueOnce({ revision: 1, objects: [{ ...character, mounted: false, props: null }] })
    .mockResolvedValue({ revision: 1, objects: [mounted] })
  const getStatus = vi.fn()
    .mockResolvedValueOnce({ assetId: mounted.props.animation, loaded: false })
    .mockResolvedValue({ assetId: mounted.props.animation, loaded: true })
  const captureStill = vi.fn(async () => {
    expect(getSnapshot).toHaveBeenCalledTimes(3)
    expect(getStatus).toHaveBeenCalledTimes(2)
    return { jobId: 'still' }
  })
  const { execute } = setup({
    scene: { getSnapshot },
    animations: { getStatus } as unknown as CameraStudioApi['animations'],
    exports: { captureStill } as unknown as CameraStudioApi['exports'],
    jobs: {
      cancel: vi.fn(),
      get: async () => ({
        jobId: 'still', kind: 'still', state: 'succeeded', progress: 1, phase: 'loaded', cancelable: false,
        result: { blob: new Blob(['png']), fileName: 'farm.png', mimeType: 'image/png' },
      }),
    },
  })

  await expect(execute({ type: 'exportStill', sceneId: scene.sceneId, rollId: 'proll_farm' }))
    .resolves.toMatchObject({ status: 'saved' })
  expect(getStatus).toHaveBeenCalledWith({ objectId: character.id })
})

test('aborting while an export job starts cancels it before native save', async () => {
  const cancel = vi.fn().mockResolvedValue(undefined)
  const get = vi.fn()
  const { execute, controller, saveExport } = setup({
    exports: {
      startVideo: vi.fn(async () => {
        controller.abort()
        return { jobId: 'pending-video' }
      }),
    } as unknown as CameraStudioApi['exports'],
    jobs: { cancel, get },
  })

  await expect(execute({ type: 'exportVideo', sceneId: scene.sceneId })).rejects.toMatchObject({ code: 'ABORTED' })
  expect(cancel).toHaveBeenCalledExactlyOnceWith({ jobId: 'pending-video' })
  expect(get).not.toHaveBeenCalled()
  expect(saveExport).not.toHaveBeenCalled()
})
