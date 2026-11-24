// @vitest-environment node

import type { CameraStudioApi } from '@dreamerbird/camera-studio'
import { expect, test, vi } from 'vitest'
import { runCameraAgentCommand, sequenceCameraAgentCommands } from './cameraAgent.js'
import type { CameraAgentRequest } from '../../../desktop/src/camera-protocol.js'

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

test('inspect projects the camera transforms and active camera without unrelated scene data', async () => {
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
  })

  await expect(execute({ type: 'inspect' })).resolves.toEqual({
    type: 'inspect',
    sceneId: 'scene-a',
    name: 'The station',
    revision: 7,
    activeCameraId: 'camera:Camera 2 / Camera',
    cameras: [
      { objectId: 'camera:Camera 2 / Camera', label: 'Camera 2', position: { x: 3, y: 6, z: 8 }, rotation: { x: 0, y: -0.7, z: 0 } },
      { objectId: 'camera:Camera 3', label: 'Camera 3' },
    ],
  })
})

test('a request for a different scene or drama is refused before calling the public API', async () => {
  const getSnapshot = vi.fn()
  const { execute } = setup({ scene: { getSnapshot } })

  await expect(execute({ type: 'inspect', sceneId: 'scene-b' })).rejects.toMatchObject({ code: 'SCENE_MISMATCH' })
  await expect(execute({ type: 'inspect' }, 'drama-b')).rejects.toMatchObject({ code: 'SCENE_MISMATCH' })
  expect(getSnapshot).not.toHaveBeenCalled()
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
