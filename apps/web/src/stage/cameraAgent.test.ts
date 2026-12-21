// @vitest-environment node

import type { WorkbenchApi } from '@dreamerbird/workbench'
import type { IProject, OnDiskState } from '@dreamerbird/core'
import { parseCameraAgentCommand } from '@dreamloom/script-core'
import { expect, test, vi } from 'vitest'
import { runCameraAgentCommand, sequenceCameraAgentCommands, type CameraAgentView } from './cameraAgent.js'
import { renderCameraPreviewFrames } from './cameraPreviewRenderer.js'
import { readStageObjectNames, setStageObjectName } from './stageObjectNames.js'
import type { CameraAgentRequest } from '../../../desktop/src/camera-protocol.js'

const scene = { dramaId: 'drama-a', sceneId: 'scene-a', name: 'The station' }
const project = {} as IProject
const emptyScene = (): OnDiskState => ({ definitionVersion: '0.4.0', revisionHistory: [], sheetsById: {} })

vi.mock('./stageObjectNames.js', () => ({
  readStageObjectNames: vi.fn(() => new Map()),
  setStageObjectName: vi.fn(),
}))

function setup(api: Partial<WorkbenchApi>, view: CameraAgentView = { timeSeconds: 0 }, getCommittedSceneState = emptyScene) {
  const controller = new AbortController()
  const flushState = vi.fn(async () => {})
  const saveExport = vi.fn().mockResolvedValue({ status: 'saved', fileName: 'station-cut.png' })
  const dispatch = sequenceCameraAgentCommands((request, signal) =>
    runCameraAgentCommand({ api: api as WorkbenchApi, sceneProps: { project }, getCommittedSceneState, flushState }, scene, request, saveExport, signal, view),
  )
  let requestId = 8
  const execute = (command: CameraAgentRequest['command'], dramaId = scene.dramaId) =>
    dispatch({ id: ++requestId, dramaId, sceneId: scene.sceneId, command }, controller.signal)
  return { execute, saveExport, controller, flushState }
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
        { id: 'model:The station_Train', kind: 'model', key: 'The station_Train', mounted: true, props: { source: '/private/train.glb' } },
        { id: 'camera:Camera 3', kind: 'camera', key: 'Camera 3', mounted: false, props: null },
      ],
    }) },
    view: { getState: async () => ({ activeCameraKey: 'Camera 2 / Camera' }) } as WorkbenchApi['view'],
    selection: { get: async () => ({ objectIds: ['model:The station_Train'] }), selectObject: vi.fn(), selectObjects: vi.fn(), pick: vi.fn(), box: vi.fn(), clear: vi.fn() },
    sequence: { getState: async () => ({ length: 10, position: 2, playing: false }) } as WorkbenchApi['sequence'],
  }, { timeSeconds: 2, cameraId: 'camera:Camera 2 / Camera' })

  await expect(execute({ type: 'inspect' })).resolves.toEqual({
    type: 'inspect',
    sceneId: 'scene-a',
    name: 'The station',
    revision: 7,
    activeCameraId: 'camera:Camera 2 / Camera',
    selectedObjectIds: ['model:The station_Train'],
    objects: [{ objectId: 'model:The station_Train', kind: 'model', label: 'Train', mounted: true }],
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
  const { execute } = setup({ assets: { list } as unknown as WorkbenchApi['assets'] })

  await expect(execute({ type: 'listResources', sceneId: scene.sceneId, kind: 'animation', query: 'walk', rig: 'humanoid' }))
    .resolves.toEqual({
      type: 'listResources', sceneId: scene.sceneId, kind: 'animation',
      entries: [{ id: 'walk-a', label: 'Locomotion', rig: 'humanoid', durationSeconds: 2 }],
    })
  expect(list).toHaveBeenCalledWith({ kind: 'animation' })
})

test('model search exposes Theatre characters and user-imported models', async () => {
  const list = vi.fn(async () => [
    { kind: 'model', id: 'female', name: 'Female', rig: 'mixamo', blobId: 'catalog:models/X Bot.glb' },
    { kind: 'model', id: 'male', name: 'Male', rig: 'mixamo', blobId: 'catalog:models/Y Bot.glb' },
    { kind: 'model', id: 'user-x', name: 'X Bot', rig: 'custom', blobId: 'user-blob' },
  ])
  const { execute } = setup({ assets: { list } as unknown as WorkbenchApi['assets'] })
  const result = await execute({ type: 'listResources', sceneId: scene.sceneId, kind: 'model' })
  expect(result).toMatchObject({ entries: [{ id: 'female' }, { id: 'male' }, { id: 'user-x' }] })
})

test('searches the placed character’s rig for presets and reads the bones of an exact pose', async () => {
  const { execute, objectId, pose } = poseFixture()
  const input = { type: 'listResources', kind: 'pose', sceneId: scene.sceneId, objectId }
  await expect(execute(parseCameraAgentCommand({ ...input, query: 'sit' }))).resolves.toMatchObject({
    entries: [{ id: pose.id, label: pose.name, rig: pose.rig }],
  })
  const details = await execute(parseCameraAgentCommand({ ...input, poseAssetId: pose.id }))
  expect(details).toMatchObject({ entries: [{ id: pose.id, bones: [
    { name: 'ForeArm', position: [0, 0.3, 0], rotation: [0, 0, 0, 1] },
  ] }] })
})

test('writes the real default pose and can author a custom zero-second pose without touching later frames', async () => {
  const { execute, objectId, pose, update, set } = poseFixture()
  const edit = { type: 'editStage', sceneId: scene.sceneId }
  const preset = { type: 'applyPose', objectId, assetId: pose.id }
  const custom = { type: 'applyCustomPose', objectId, basePoseAssetId: pose.id,
    bones: [{ name: 'ForeArm', rotation: [0, 0, 0.6, 0.8] }] }
  const customValue = JSON.stringify({ kind: 'custom', bones: { ForeArm: { position: [0, 0.3, 0], rotation: [0, 0, 0.6, 0.8] } } })

  await expect(execute(parseCameraAgentCommand({ ...edit, expectedRevision: 7, operation: preset })))
    .resolves.toMatchObject({ operation: preset, revision: 8 })
  expect(update).toHaveBeenCalledWith({ objectId, expectedRevision: 7,
    props: { defaultPose: JSON.stringify({ kind: 'lib', id: pose.id }) } })
  await expect(execute(parseCameraAgentCommand({ ...edit, expectedRevision: 8, operation: custom })))
    .resolves.toMatchObject({ operation: custom, revision: 9 })
  expect(update).toHaveBeenLastCalledWith({ objectId, expectedRevision: 8, props: { defaultPose: customValue } })
  expect(set).not.toHaveBeenCalled()

  const atZero = { ...custom, timeSeconds: 0 }
  await expect(execute(parseCameraAgentCommand({ ...edit, expectedRevision: 9, operation: atZero })))
    .resolves.toMatchObject({ operation: atZero, revision: 10 })
  expect(set).toHaveBeenCalledExactlyOnceWith({ objectId, propPath: ['pose'], at: 0, value: customValue, expectedRevision: 9 })
  expect(update).toHaveBeenCalledTimes(2)
})

test('rejects a pose from a different rig before mutating the scene', async () => {
  const { execute, objectId, update, set } = poseFixture()
  await expect(execute(parseCameraAgentCommand({ type: 'editStage', sceneId: scene.sceneId, expectedRevision: 7,
    operation: { type: 'applyPose', objectId, assetId: 'other-sit' },
  }))).rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
  expect(update).not.toHaveBeenCalled()
  expect(set).not.toHaveBeenCalled()
})

test('releases the IK session and permits readback after a revision conflict', async () => {
  const objectId = 'model:Y Bot'
  const timeSeconds = 1.5
  const point = {
    pointId: 'armR', position: { x: 0.32, y: 1.1, z: 0.45 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 }, canRotate: true,
  }
  const start = vi.fn(async () => ({ objectId }))
  const cancel = vi.fn(async () => ({ objectId }))
  const setIkTarget = vi.fn(async () => ({ objectId, point }))
  const commit = vi.fn(async () => ({ objectId }))
  const seek = vi.fn().mockResolvedValue(undefined)
  const { execute } = setup({
    scene: { getSnapshot: async () => ({ revision: 8, objects: [] }) },
    objects: { get: async () => ({ mounted: true }) } as unknown as WorkbenchApi['objects'],
    sequence: { getState: async () => ({ length: 5, position: 2, playing: false }), seek } as unknown as WorkbenchApi['sequence'],
    poses: { session: { start, cancel, commit, setIkTarget, listIkPoints: async () => ({ objectId, points: [point] }) } } as unknown as WorkbenchApi['poses'],
  })
  const edit = parseCameraAgentCommand({
    type: 'editStage', sceneId: scene.sceneId, expectedRevision: 7,
    operation: { type: 'adjustPose', objectId, timeSeconds, mode: 'local',
      targets: [{ pointId: 'armR', position: { ...point.position, y: 1.2 } }] },
  })

  await expect(execute(edit)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' })
  expect(setIkTarget).not.toHaveBeenCalled()
  expect(commit).not.toHaveBeenCalled()
  expect(cancel).toHaveBeenCalledTimes(1)
  expect(seek).toHaveBeenLastCalledWith({ position: 2 })

  await expect(execute({ type: 'listResources', sceneId: scene.sceneId, kind: 'poseControls', objectId, timeSeconds }))
    .resolves.toMatchObject({ entries: [{ id: point.pointId, position: point.position }] })
  expect(start).toHaveBeenCalledTimes(2)
  expect(cancel).toHaveBeenCalledTimes(2)
  expect(seek).toHaveBeenLastCalledWith({ position: 2 })
})

function poseFixture() {
  const objectId = 'model:Y Bot'
  const pose = { kind: 'pose', id: 'sit', rig: 'mixamo', name: 'Sit',
    bones: { ForeArm: { position: [0, 0.3, 0], rotation: [0, 0, 0, 1] } } }
  const otherPose = { ...pose, id: 'other-sit', rig: 'other' }
  const model = { kind: 'model', id: 'y-bot', rig: pose.rig, name: 'Y Bot' }
  const update = vi.fn(async ({ expectedRevision }: { expectedRevision: number }) => ({ revision: expectedRevision + 1 }))
  const set = vi.fn(async ({ expectedRevision }: { expectedRevision: number }) => ({ revision: expectedRevision + 1 }))
  const api = {
    assets: { list: async () => [pose, otherPose], get: async ({ assetId }: { assetId: string }) =>
      [pose, otherPose, model].find(({ id }) => id === assetId) },
    objects: { get: async () => ({ key: 'Y Bot', mounted: true, props: { defaultPose: '', pose: '' } }), update },
    sequence: { getState: async () => ({ length: 5, position: 0, playing: false }) },
    keyframes: { set },
  } as unknown as WorkbenchApi
  const readScene = () => ({ ...emptyScene(), sheetsById: { Scene: { staticOverrides: { byObject: {
    Placements: { list: JSON.stringify([{ key: 'Y Bot', libraryEntryId: model.id }]) },
  } } } } })
  return { ...setup(api, undefined, readScene), objectId, pose, update, set }
}

test('model and primitive placement pass the instance name through the agent protocol', async () => {
  const createModel = vi.fn().mockResolvedValue({ objectId: 'model:门口守卫', revision: 8 })
  const createPrimitive = vi.fn().mockResolvedValue({ objectId: 'model:接待柜台', revision: 9 })
  const { execute } = setup({
    models: { create: createModel } as unknown as WorkbenchApi['models'],
    primitives: { create: createPrimitive },
  })
  const position = { x: 1, y: 0, z: -2 }
  const base = { type: 'editStage', sceneId: scene.sceneId } as const
  const model = { type: 'placeModel', name: 'The station - 门口守卫', assetId: 'model-asset', position } as const
  const primitive = { type: 'placePrimitive', name: 'The station／大厅／接待柜台', kind: 'box', position } as const

  await expect(execute(parseCameraAgentCommand({ ...base, expectedRevision: 7, operation: model })))
    .resolves.toMatchObject({ operation: { ...model, name: '门口守卫', objectId: 'model:门口守卫' }, revision: 8 })
  await expect(execute(parseCameraAgentCommand({ ...base, expectedRevision: 8, operation: primitive })))
    .resolves.toMatchObject({ operation: { ...primitive, name: '接待柜台', objectId: 'model:接待柜台' }, revision: 9 })
  expect(createModel).toHaveBeenCalledWith({ name: '门口守卫', assetId: model.assetId, position, expectedRevision: 7 })
  expect(createPrimitive).toHaveBeenCalledWith({ name: '接待柜台', kind: primitive.kind, position, expectedRevision: 8 })
})

test('deleting a model does not require it to mount', async () => {
  const objectId = 'model:Loading chair'
  const get = vi.fn().mockResolvedValue({ mounted: false })
  const deleteObject = vi.fn().mockResolvedValue({ deleted: objectId, revision: 8 })
  const { execute } = setup({ objects: { get, delete: deleteObject } as unknown as WorkbenchApi['objects'] })
  const operation = { type: 'deleteObject', objectId }
  const command = parseCameraAgentCommand({ type: 'editStage', sceneId: scene.sceneId, expectedRevision: 7, operation })

  await expect(execute(command)).resolves.toEqual({ type: 'editStage', sceneId: scene.sceneId, revision: 8, operation })
  expect(get).not.toHaveBeenCalled()
  expect(deleteObject).toHaveBeenCalledExactlyOnceWith({ objectId, expectedRevision: 7 })
})

test('renames a scene instance by ID and reports its display name during inspection', async () => {
  const objectId = 'model:Chair'
  const names = new Map<string, string>()
  let revision = 7
  vi.mocked(setStageObjectName).mockImplementationOnce((_project, key, name) => {
    names.set(key, name)
    revision += 1
  })
  vi.mocked(readStageObjectNames).mockReturnValueOnce(names)
  const chair = { id: objectId, kind: 'model', key: 'Chair', mounted: false, props: null } as const
  const { execute } = setup({
    objects: { get: async (args: { objectId: string }) => {
      if (args.objectId !== objectId) throw { code: 'OBJECT_NOT_FOUND' }
      return chair
    } } as unknown as WorkbenchApi['objects'],
    scene: { getSnapshot: async () => ({ revision, objects: [chair] }) },
    selection: { get: async () => ({ objectIds: [] }), selectObject: vi.fn(), selectObjects: vi.fn(), pick: vi.fn(), box: vi.fn(), clear: vi.fn() },
    sequence: { getState: async () => ({ length: 10, position: 0, playing: false }) } as WorkbenchApi['sequence'],
  })
  const command = parseCameraAgentCommand({ type: 'editStage', sceneId: scene.sceneId, expectedRevision: 7,
    operation: { type: 'renameObject', objectId, name: '窗边椅' },
  })
  await expect(execute(command)).resolves.toMatchObject({ revision: 8, operation: { objectId, name: '窗边椅' } })
  await expect(execute(command)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' })
  await expect(execute({ type: 'inspect' })).resolves.toMatchObject({
    objects: [{ objectId, label: '窗边椅' }],
  })
})

test('dispatches group edits to native collections and reports the member IDs during inspection', async () => {
  const objectIds = ['model:Chair 1', 'model:Chair 2']
  const groupId = 'audience-row'
  const name = 'Audience row'
  const delta = { translation: { x: 2, y: 0, z: 0 }, scale: 2 }
  const collections = {
    list: vi.fn().mockResolvedValue([{ id: groupId, name, objectIds }]),
    create: vi.fn().mockResolvedValue({ id: groupId, revision: 8 }),
    update: vi.fn().mockResolvedValue({ revision: 9 }),
    transform: vi.fn().mockResolvedValue({ revision: 10 }),
    delete: vi.fn().mockResolvedValue({ revision: 11 }),
  }
  const getObject = vi.fn().mockResolvedValue({ mounted: true })
  const { execute } = setup({
    collections,
    objects: { get: getObject },
    scene: { getSnapshot: async () => ({ revision: 8, objects: [] }) },
    selection: { get: async () => ({ objectIds: [] }), selectObject: vi.fn(), selectObjects: vi.fn(), pick: vi.fn(), box: vi.fn(), clear: vi.fn() },
    sequence: { getState: async () => ({ length: 10, position: 0, playing: false }) },
  } as unknown as Partial<WorkbenchApi>)
  const edit = (expectedRevision: number, operation: unknown) => execute(parseCameraAgentCommand({
    type: 'editStage', sceneId: scene.sceneId, expectedRevision, operation,
  }))

  await expect(edit(7, { type: 'createGroup', name, objectIds })).resolves.toMatchObject({
    revision: 8, operation: { type: 'createGroup', groupId, name, objectIds },
  })
  await expect(execute({ type: 'inspect' })).resolves.toMatchObject({ groups: [{ groupId, name, objectIds }] })
  await expect(edit(8, { type: 'updateGroup', groupId, name: 'Seats' })).resolves.toMatchObject({ revision: 9 })
  await expect(edit(9, { type: 'transformGroup', groupId, ...delta })).resolves.toMatchObject({ revision: 10 })
  await expect(edit(10, { type: 'deleteGroup', groupId })).resolves.toMatchObject({ revision: 11 })

  expect(collections.create).toHaveBeenCalledExactlyOnceWith({ name, objectIds, expectedRevision: 7 })
  expect(collections.update).toHaveBeenCalledExactlyOnceWith({ id: groupId, name: 'Seats', expectedRevision: 8 })
  expect(getObject.mock.calls).toEqual(objectIds.map((objectId) => [{ objectId }]))
  expect(collections.transform).toHaveBeenCalledExactlyOnceWith({ id: groupId, ...delta, expectedRevision: 9 })
  expect(collections.delete).toHaveBeenCalledExactlyOnceWith({ id: groupId, expectedRevision: 10 })
})

test.each([
  ['REVISION_CONFLICT', 'REVISION_CONFLICT'],
  ['OBJECT_NOT_FOUND', 'STAGE_OBJECT_UNAVAILABLE'],
])('handles a delete rejected by the SDK with %s', async (sdkCode, agentCode) => {
  const objectId = 'model:Chair'
  const deleteObject = vi.fn().mockRejectedValue({ code: sdkCode })
  const { execute } = setup({ objects: { delete: deleteObject } as unknown as WorkbenchApi['objects'] })
  const command = parseCameraAgentCommand({
    type: 'editStage', sceneId: scene.sceneId, expectedRevision: 7,
    operation: { type: 'deleteObject', objectId },
  })

  await expect(execute(command)).rejects.toMatchObject({ code: agentCode })
  expect(deleteObject).toHaveBeenCalledExactlyOnceWith({ objectId, expectedRevision: 7 })
})

test('preview returns to the temporary viewpoint after deleting the selected agent camera', async () => {
  const cameraId = 'camera:Shot Camera'
  const preview = vi.fn().mockResolvedValue([{ timeMs: 0, data: new ArrayBuffer(24) }])
  const deleteObject = vi.fn().mockResolvedValue({ deleted: cameraId, revision: 8 })
  const { execute } = setup({
    objects: { delete: deleteObject } as unknown as WorkbenchApi['objects'],
    sequence: { getState: async () => ({ length: 10, position: 0, playing: false }) } as WorkbenchApi['sequence'],
  }, { timeSeconds: 0, cameraId, preview })
  const command = parseCameraAgentCommand({
    type: 'editStage', sceneId: scene.sceneId, expectedRevision: 7,
    operation: { type: 'deleteObject', objectId: cameraId },
  })

  await expect(execute(command)).resolves.toMatchObject({ revision: 8 })
  await expect(execute({ type: 'previewFrames', sceneId: scene.sceneId, timesMs: [0] }))
    .resolves.toMatchObject({ cameraId: null })
  expect(preview).toHaveBeenCalledWith({ view: expect.any(Object) }, [0], expect.any(AbortSignal))
})

test('a character can follow a preset path with scoped progress keyframes and a library animation', async () => {
  const createPreset = vi.fn().mockResolvedValue({ pathId: 'path:Orbit', revision: 8, pointKeys: [] })
  const bind = vi.fn().mockResolvedValue({ revision: 9 })
  const get = vi.fn().mockResolvedValueOnce({ mounted: false }).mockResolvedValue({ mounted: true })
  const insert = vi.fn().mockResolvedValue({ revision: 10, clipId: 'walk' })
  const update = vi.fn().mockResolvedValue({ revision: 11 })
  const apply = vi.fn().mockResolvedValue({ revision: 12 })
  const { execute } = setup({
    paths: { createPreset } as unknown as WorkbenchApi['paths'],
    objects: { get } as unknown as WorkbenchApi['objects'],
    characterPaths: { bind, unbind: vi.fn(), get: async () => ({ status: 'active', pathId: 'path:Orbit', orient: true, progress: 0, offset: 0, influence: 1, tilt: false }) },
    characterPathClips: { insert, update, list: vi.fn(), remove: vi.fn() },
    sequence: { getState: async () => ({ length: 10, position: 0, playing: false }) } as WorkbenchApi['sequence'],
    animations: { apply } as unknown as WorkbenchApi['animations'],
  })
  const objectId = 'model:Actor'
  const pathId = 'path:Orbit'
  const base = { type: 'editStage', sceneId: scene.sceneId } as const

  await expect(execute({ ...base, expectedRevision: 7, operation: { type: 'createPath', preset: 'circle' } }))
    .resolves.toMatchObject({ operation: { type: 'createPath', pathId }, revision: 8 })
  await expect(execute({ ...base, expectedRevision: 8, operation: { type: 'bindPath', objectId, pathId, orient: true } }))
    .resolves.toMatchObject({ operation: { type: 'bindPath', objectId, pathId }, revision: 9 })
  await expect(execute({ ...base, expectedRevision: 9, operation: { type: 'insertPathClip', objectId, pathId, startMs: 0, durationMs: 6000 } }))
    .resolves.toMatchObject({ revision: 10 })
  await expect(execute({ ...base, expectedRevision: 10, operation: { type: 'updatePathClip', objectId, clipId: 'walk', durationMs: 7000 } }))
    .resolves.toMatchObject({ revision: 11 })
  await expect(execute({ ...base, expectedRevision: 11, operation: { type: 'applyAnimation', objectId, assetId: 'walk-a' } }))
    .resolves.toMatchObject({ revision: 12 })

  expect(createPreset).toHaveBeenCalledWith({ preset: 'circle', expectedRevision: 7 })
  expect(get).toHaveBeenNthCalledWith(1, { objectId })
  expect(get).toHaveBeenNthCalledWith(2, { objectId })
  expect(get).toHaveBeenNthCalledWith(3, { objectId: pathId })
  expect(bind).toHaveBeenCalledWith({ objectId, pathId, orient: true, expectedRevision: 8 })
  expect(insert).toHaveBeenCalledWith({ objectId, pathId, startMs: 0, durationMs: 6000, expectedRevision: 9 })
  expect(update).toHaveBeenCalledWith({ objectId, clipId: 'walk', durationMs: 7000, expectedRevision: 10 })
  expect(apply).toHaveBeenCalledWith({ objectId, assetId: 'walk-a', expectedRevision: 11 })
})

test('the chat seeks its own playhead while the visible playhead stays put', async () => {
  const seek = vi.fn(async ({ position }: { position: number }) => ({ length: 10, position, playing: false }))
  const view = { timeSeconds: 6 }
  const { execute } = setup({
    scene: { getSnapshot: async () => ({ revision: 12, objects: [] }) },
    sequence: { seek, getState: async () => ({ length: 10, position: 6, playing: false }) } as unknown as WorkbenchApi['sequence'],
  }, view)
  const command = {
    type: 'editStage', sceneId: scene.sceneId, expectedRevision: 12,
    operation: { type: 'seekTimeline', timeSeconds: 0 },
  } as const

  await expect(execute({ ...command, expectedRevision: 11 })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' })
  expect(seek).not.toHaveBeenCalled()
  await expect(execute(command)).resolves.toMatchObject({ revision: 12, operation: command.operation })
  expect(view.timeSeconds).toBe(0)
  expect(seek).not.toHaveBeenCalled()
})

test('a request for a different scene or drama is refused before calling the public API', async () => {
  const getSnapshot = vi.fn()
  const { execute } = setup({ scene: { getSnapshot } })

  await expect(execute({ type: 'inspect', sceneId: 'scene-b' })).rejects.toMatchObject({ code: 'SCENE_MISMATCH' })
  await expect(execute({ type: 'inspect' }, 'drama-b')).rejects.toMatchObject({ code: 'SCENE_MISMATCH' })
  expect(getSnapshot).not.toHaveBeenCalled()
})

test('preview samples a formal camera without ever switching the visible camera', async () => {
  const setActive = vi.fn()
  const data = new ArrayBuffer(42)
  const preview = vi.fn<NonNullable<CameraAgentView['preview']>>(async (_camera, timesMs) =>
    timesMs.map((timeMs) => ({ timeMs, data })))
  const getView = vi.fn().mockResolvedValue({ activeCameraKey: 'Main' })
  const { execute, saveExport, controller } = setup({
    scene: { getSnapshot: async () => ({ revision: 7, objects: [] }) },
    view: { getState: getView } as unknown as WorkbenchApi['view'],
    cameras: { setActive } as unknown as WorkbenchApi['cameras'],
    sequence: { getState: async () => ({ length: 10, position: 2, playing: false }) } as WorkbenchApi['sequence'],
  }, { timeSeconds: 0, preview })

  await expect(execute({ type: 'previewFrames', sceneId: scene.sceneId, cameraId: 'camera:Side', timesMs: [0, 750] }))
    .resolves.toEqual({ type: 'previewFrames', sceneId: scene.sceneId, cameraId: 'camera:Side', frames: [{ timeMs: 0, data }, { timeMs: 750, data }] })
  expect(preview).toHaveBeenCalledExactlyOnceWith({ key: 'Side' }, [0, 750], controller.signal)
  expect(setActive).not.toHaveBeenCalled()
  expect(getView).not.toHaveBeenCalled()
  expect(saveExport).not.toHaveBeenCalled()
})

test('the Agent requests a 640×360 render from the stage preview exporter', async () => {
  const captureFrame = vi.fn(async () => ({ jobId: 'preview' }))
  const blob = new Blob(['preview'], { type: 'image/png' })
  const api = {
    exports: { captureFrame },
    jobs: {
      get: async () => ({
        state: 'succeeded', result: { blob, mimeType: blob.type, timeMs: 250 },
      }),
    },
  } as unknown as WorkbenchApi

  await expect(renderCameraPreviewFrames({ api }, { key: 'Shot' }, [250], new AbortController().signal))
    .resolves.toEqual([{ timeMs: 250, data: await blob.arrayBuffer() }])
  expect(captureFrame).toHaveBeenCalledExactlyOnceWith({
    camera: { key: 'Shot' }, timeMs: 250, output: { width: 640, height: 360 },
  })
})

test('a private preview viewpoint is reused in the turn without creating a scene camera', async () => {
  const data = new ArrayBuffer(42)
  const preview = vi.fn<NonNullable<CameraAgentView['preview']>>(async (_camera, timesMs) =>
    timesMs.map((timeMs) => ({ timeMs, data })))
  const create = vi.fn()
  const { execute, controller } = setup({
    sequence: { getState: async () => ({ length: 10, position: 9, playing: true }) } as WorkbenchApi['sequence'],
    cameras: { create } as unknown as WorkbenchApi['cameras'],
  }, { timeSeconds: 2, preview })
  const view = { position: { x: 2, y: 3, z: 4 }, target: { x: 0, y: 1, z: 0 } }
  const command = { type: 'previewFrames', sceneId: scene.sceneId } as const
  await expect(execute({ ...command, view })).resolves.toMatchObject({ cameraId: null })
  await expect(execute(command)).resolves.toMatchObject({ cameraId: null })
  expect(preview).toHaveBeenLastCalledWith({ view }, [2000], controller.signal)
  expect(create).not.toHaveBeenCalled()
})

test('camera creation without a transform uses the private viewing pose', async () => {
  const create = vi.fn().mockResolvedValue({ objectId: 'camera:Shot Camera', revision: 8, extra: 'private' })
  const position = { x: 0, y: 1, z: 5 }
  const { execute } = setup({ cameras: { create } as unknown as WorkbenchApi['cameras'] }, {
    timeSeconds: 0, previewView: { position, target: { x: 0, y: 1, z: 0 } },
  })

  await expect(execute({ type: 'createCamera', sceneId: scene.sceneId })).resolves.toEqual({
    type: 'createCamera', sceneId: scene.sceneId, objectId: 'camera:Shot Camera', revision: 8,
  })
  expect(create).toHaveBeenCalledWith({ transform: { position, rotation: { x: -0, y: 0, z: -0 } } })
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
    cameras: { create } as unknown as WorkbenchApi['cameras'],
    exports: { captureStill } as unknown as WorkbenchApi['exports'],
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

test('camera activation selects the formal camera for the Agent without switching the visible camera', async () => {
  const setActive = vi.fn()
  const view: CameraAgentView = { timeSeconds: 0 }
  const { execute } = setup({
    cameras: { setActive } as unknown as WorkbenchApi['cameras'],
    scene: { getSnapshot: async () => ({
      revision: 1,
      objects: [{ id: 'camera:Shot Camera 2', kind: 'camera', key: 'Shot Camera 2', mounted: true, props: null }],
    }) },
  }, view)

  await expect(execute({ type: 'activateCamera', sceneId: scene.sceneId, objectId: 'camera:Shot Camera 2' }))
    .resolves.toEqual({ type: 'activateCamera', sceneId: scene.sceneId, objectId: 'camera:Shot Camera 2' })
  expect(view.cameraId).toBe('camera:Shot Camera 2')
  expect(setActive).not.toHaveBeenCalled()
})

test('camera updates forward only requested transform axes and expected revision', async () => {
  const update = vi.fn().mockResolvedValue({ revision: 10 })
  const { execute } = setup({ objects: { update } as unknown as WorkbenchApi['objects'] })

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
  const { execute } = setup({ objects: { update } as unknown as WorkbenchApi['objects'] })

  await expect(execute({
    type: 'updateCamera', sceneId: scene.sceneId,
    objectId: 'camera:Shot Camera', position: { x: 0, y: 0, z: 0 }, expectedRevision: 9,
  })).rejects.toMatchObject({ message: 'REVISION_CONFLICT', code: 'REVISION_CONFLICT' })
})

test('the agent receives the final native save name without file bytes', async () => {
  const captureStill = vi.fn().mockResolvedValue({ jobId: 'still' })
  const blob = new Blob(['png'], { type: 'image/png' })
  const { execute, saveExport } = setup({
    exports: { captureStill } as unknown as WorkbenchApi['exports'],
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
    animations: { getStatus } as unknown as WorkbenchApi['animations'],
    exports: { captureStill } as unknown as WorkbenchApi['exports'],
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
    } as unknown as WorkbenchApi['exports'],
    jobs: { cancel, get },
  })

  await expect(execute({ type: 'exportVideo', sceneId: scene.sceneId })).rejects.toMatchObject({ code: 'ABORTED' })
  expect(cancel).toHaveBeenCalledExactlyOnceWith({ jobId: 'pending-video' })
  expect(get).not.toHaveBeenCalled()
  expect(saveExport).not.toHaveBeenCalled()
})

test('Scene Pipe validates without writing and forwards the checked revision and IDs', async () => {
  const script = 'part = solid("result = box(1, 2, 3)")'
  const plan = { steps: 1, assetIds: [], revision: 7 }
  const receipt = { ...plan, revision: 8, objects: { part: 'model:Box' }, stripIds: [], clipIds: [], jobIds: [] }
  const pipe = { validate: vi.fn().mockResolvedValue(plan), execute: vi.fn().mockResolvedValue(receipt) }
  const { execute } = setup({ pipe })
  const sceneId = scene.sceneId
  await expect(execute({ type: 'validatePipe', sceneId, script })).resolves.toMatchObject(plan)
  expect(pipe.execute).not.toHaveBeenCalled()
  await expect(execute({ type: 'editStage', sceneId, expectedRevision: 7, operation: { type: 'executePipe', script } }))
    .resolves.toMatchObject({ revision: 8, operation: { objects: receipt.objects } })
  expect(pipe.execute).toHaveBeenCalledWith({ script, expectedRevision: 7 })
})

test('native modifier writes carry the inspected hash and reject stale edits', async () => {
  const objectId = 'model:Plate'
  const stats = { vertices: 24, triangles: 12, edges: 12, faces: 6 }
  const inspect = vi.fn().mockResolvedValue({ revision: 4, inputHash: 'before', stats,
    modifiers: [{ id: 'op1', kind: 'recipe', enabled: true, code: 'result = box(1,1,1)' }] })
  const apply = vi.fn().mockResolvedValueOnce({ revision: 5, inputHash: 'after', stats })
    .mockRejectedValueOnce({ code: 'REVISION_CONFLICT' })
  const { execute } = setup({
    modeling: { inspect, apply } as unknown as WorkbenchApi['modeling'],
    objects: { get: async () => ({ mounted: true }) } as unknown as WorkbenchApi['objects'],
  })
  const sceneId = scene.sceneId
  await expect(execute({ type: 'inspectModel', sceneId, objectId })).resolves.toMatchObject({ inputHash: 'before', revision: 4 })
  const ops = [{ op: 'setParam' as const, id: 'op1', field: 'code', value: 'result = box(2,1,1)' }]
  const command = parseCameraAgentCommand({ type: 'editStage', sceneId, expectedRevision: 4,
    operation: { type: 'editModifiers', objectId, expectedInputHash: 'before', ops } })
  await expect(execute(command)).resolves.toMatchObject({ revision: 5, operation: { inputHash: 'after' } })
  expect(apply).toHaveBeenCalledWith({ objectId, expectedRevision: 4, expectedInputHash: 'before', ops })
  await expect(execute(command)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' })
})

test('bakeModel rejects stale revisions and returns the actual reusable library entry', async () => {
  const bakeAsset = vi.fn().mockResolvedValue({ jobId: 'bake' })
  const { execute } = setup({
    objects: { get: async () => ({ mounted: true }) } as unknown as WorkbenchApi['objects'],
    scene: { getSnapshot: async () => ({ revision: 8, objects: [] }) },
    modeling: { bakeAsset } as unknown as WorkbenchApi['modeling'],
    jobs: { get: async () => ({ state: 'succeeded', result: { assetId: 'plate', name: 'Plate (2)', frame: 3 } }) } as unknown as WorkbenchApi['jobs'],
  })
  const operation = { type: 'bakeModel', objectId: 'model:Plate', name: 'Plate', frame: 3 } as const
  const command = { type: 'editStage', sceneId: scene.sceneId, operation } as const
  await expect(execute({ ...command, expectedRevision: 7 })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' })
  expect(bakeAsset).not.toHaveBeenCalled()
  await expect(execute({ ...command, expectedRevision: 8 })).resolves.toMatchObject({
    revision: 8, operation: { assetId: 'plate', name: 'Plate (2)', frame: 3 },
  })
  expect(bakeAsset).toHaveBeenCalledWith({ objectId: 'model:Plate', name: 'Plate', frame: 3 })
})

test('topology pages preserve stable IDs and busy previews block mutation', async () => {
  const sceneId = scene.sceneId
  const objectId = 'model:Plate'
  const stats = { vertices: 2, edges: 0, faces: 0, triangles: 0 }
  const context = { busy: true, tool: 'mesh.slide', region: 'viewport', mode: 'mesh', operators: [], selectionCount: 1 }
  const apply = vi.fn().mockResolvedValue({ revision: 6, generation: 9, inputHash: 'next', stats, selection: { edges: [23] } })
  const { execute } = setup({
    context: { inspect: async () => context },
    objects: { get: async () => ({ mounted: true }) } as unknown as WorkbenchApi['objects'],
    modeling: {
      capabilities: async () => ({ topologyOperations: ['connect'], version: 25, backend: 'rust-wasm',
        primitives: ['box'], operations: ['reselect'], modifiers: ['meshEdit'], limits: { maxBevelSegments: 32 } }),
      inspect: async () => ({ revision: 5, inputHash: 'old', modifiers: [], stats,
        topology: { mesh: { generation: 8, vertices: [{ id: 4, position: [0,0,0] }, { id: 17, position: [1,0,0] }], edges: [], faces: [] },
          diagnostics: { solid: false, boundary: [], nonManifold: [] } } }),
      apply,
    } as unknown as WorkbenchApi['modeling'],
  })
  await expect(execute({ type: 'inspectContext', sceneId })).resolves.toMatchObject({
    busy: true, topologyOperations: ['connect'], modeling: { version: 25, limits: { maxBevelSegments: 32 } },
  })
  await expect(execute({ type: 'inspectModel', sceneId, objectId, topology: true, offset: 1, limit: 1 }))
    .resolves.toMatchObject({ topology: { generation: 8, vertices: [{ id: 17 }] } })
  const ops = [{ op: 'connect', vertices: [4,17] }]
  const input = { objectId, expectedInputHash: 'old', expectedGeneration: 8, ops }
  const edit = parseCameraAgentCommand({ type: 'editStage', sceneId, expectedRevision: 5, operation: { type: 'editTopology', ...input } })
  await expect(execute(edit)).rejects.toMatchObject({ code: 'CONTEXT_CHANGED' })
  expect(apply).not.toHaveBeenCalled()
  context.busy = false
  await expect(execute(edit)).resolves.toMatchObject({ revision: 6, operation: { generation: 9, selection: { edges: [23] } } })
  expect(apply).toHaveBeenCalledWith({ ...input, expectedRevision: 5 })
})

test('mesh creation carries the revision and Pipe reports a changed selection', async () => {
  const sceneId = scene.sceneId
  const create = vi.fn().mockResolvedValue({ objectId: 'model:mesh', revision: 4, inputHash: 'initial' })
  const { execute } = setup({
    modeling: { create } as unknown as WorkbenchApi['modeling'],
    pipe: { validate: vi.fn().mockRejectedValue({ code: 'INVALID_STATE' }), execute: vi.fn() },
  })
  await expect(execute({ type: 'editStage', sceneId, expectedRevision: 3, operation: { type: 'createMesh' } }))
    .resolves.toMatchObject({ revision: 4, operation: { objectId: 'model:mesh', inputHash: 'initial' } })
  expect(create).toHaveBeenCalledWith({ base: { kind: 'mesh' }, expectedRevision: 3 })
  await expect(execute({ type: 'validatePipe', sceneId, script: 'require_context(selectionCount=1)\npause()' }))
    .rejects.toMatchObject({ code: 'CONTEXT_CHANGED' })
})

test('M25 sends one revision-guarded batch, preserving every mesh receipt', async () => {
  const targets = ['model:A', 'model:B'].map((objectId, i) => ({
    objectId, expectedGeneration: i, expectedInputHash: 'hash' + i,
    ops: [{ op: 'bevel', edges: [1], amount: 0.05 }],
  }))
  const results = targets.map(({ objectId }, i) => ({
    objectId, inputHash: 'next' + i, generation: i + 1, stats: { vertices: 8, triangles: 12, edges: 12, faces: 6 },
    selection: { edges: [3] }, diagnostics: { solid: true, boundary: [], nonManifold: [] }, warnings: [], remap: {},
  }))
  const applyMulti = vi.fn().mockResolvedValueOnce({ revision: 8, results }).mockRejectedValueOnce({ code: 'REVISION_CONFLICT' })
  const { execute } = setup({ modeling: { applyMulti } as unknown as WorkbenchApi['modeling'] })
  const command = parseCameraAgentCommand({ type: 'editStage', sceneId: scene.sceneId, expectedRevision: 7,
    operation: { type: 'editMeshes', targets } })
  await expect(execute(command)).resolves.toMatchObject({ revision: 8, operation: { type: 'editMeshes', results } })
  expect(applyMulti).toHaveBeenCalledExactlyOnceWith({ expectedRevision: 7, targets })
  await expect(execute(command)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' })
})

test('DreamBird action edits use source milliseconds, revision checks and clip IDs', async () => {
  const reply = { revision: 6, actionId: 'action-1' }
  const setComponentCurve = vi.fn().mockResolvedValue(reply)
  const moveKeyframes = vi.fn().mockResolvedValue(reply)
  const setStripBlend = vi.fn().mockResolvedValue({ revision: 6 })
  const setTrackBlend = vi.fn().mockResolvedValue({ revision: 6 })
  const { execute } = setup({
    objects: { get: async () => ({ mounted: true }) } as unknown as WorkbenchApi['objects'],
    actions: { setComponentCurve, moveKeyframes } as unknown as WorkbenchApi['actions'],
    animationStrips: { setStripBlend, setTrackBlend } as unknown as WorkbenchApi['animationStrips'],
  })
  const objectId = 'model:Actor'
  const edit = (operation: object) => execute(parseCameraAgentCommand({
    type: 'editStage', sceneId: scene.sceneId, expectedRevision: 5, operation: { objectId, ...operation },
  }))
  const key = { channel: { kind: 'position' }, timeMs: 300 }
  const curve = { interpolation: 'bezier', handles: [0.2, -1, 0.7, 2] }
  await edit({ type: 'setActionCurve', clipId: 'walk', ...key, component: 'position.x', curve })
  expect(setComponentCurve).toHaveBeenCalledWith({ objectId, ...key, component: 'position.x', curve, expectedRevision: 5, stripId: 'walk' })
  await edit({ type: 'editActionKeys', clipId: 'walk', keys: [key], edit: { kind: 'move', deltaMs: -100 } })
  expect(moveKeyframes).toHaveBeenCalledWith({ objectId, stripId: 'walk', expectedRevision: 5, keys: [key], deltaMs: -100 })
  await edit({ type: 'setClipBlend', clipId: 'wave', mask: 'right_arm', blendInMs: 100 })
  expect(setStripBlend).toHaveBeenCalledWith({ objectId, stripId: 'wave', expectedRevision: 5, mask: 'right_arm', blendInMs: 100 })
  await edit({ type: 'setTrackBlend', trackId: 'upper', blend: 'additive', influence: 0.5 })
  expect(setTrackBlend).toHaveBeenCalledWith({ objectId, trackId: 'upper', expectedRevision: 5, blend: 'additive', influence: 0.5 })
})

test('Pipe preflight can inspect mesh capabilities only during the authorized agent turn', async () => {
  const { stageModeling } = await import('./modelingAccess')
  const signal = new AbortController().signal
  const validate = vi.fn(async () => {
    expect(stageModeling.agentEditLease(project)).toBeDefined()
    return { steps: 1, assetIds: [], revision: 1 }
  })
  const api = { pipe: { validate } } as unknown as WorkbenchApi
  await runCameraAgentCommand({ api, sceneProps: { project }, getCommittedSceneState: emptyScene, flushState: async () => {} }, scene, {
    id: 1, dramaId: scene.dramaId, sceneId: scene.sceneId, turnId: 'turn-1',
    command: { type: 'validatePipe', sceneId: scene.sceneId, script: 'a = mesh()' },
  }, vi.fn(), signal, { timeSeconds: 0 })
  expect(validate).toHaveBeenCalledOnce()
  expect(stageModeling.agentEditLease(project)).toBeUndefined()
})

test('one observation bypasses the selected camera without replacing it', async () => {
  const preview = vi.fn<NonNullable<CameraAgentView['preview']>>(async (_camera, timesMs) =>
    timesMs.map(timeMs => ({ timeMs, data: new ArrayBuffer(42) })))
  const { execute } = setup({
    sequence: { getState: async () => ({ length: 10 }) } as WorkbenchApi['sequence'],
  }, { timeSeconds: 2, cameraId: 'camera:Side', preview })
  const command = { type: 'previewFrames', sceneId: scene.sceneId } as const
  await expect(execute({ ...command, observe: 'scene' })).resolves.toMatchObject({ cameraId: null })
  expect(preview).toHaveBeenCalledExactlyOnceWith({ observe: 'scene' }, [2000], expect.any(AbortSignal))
  await expect(execute(command)).resolves.toMatchObject({ cameraId: 'camera:Side' })
})

test('Pipe preserves the failing step for both preflight and execution without copying the scene', async () => {
  const sceneId = scene.sceneId
  const script = 'part = solid("result = box(1, 2, 3)")'
  const error = {
    code: 'CAPABILITY_UNAVAILABLE', message: 'READ_ONLY',
    details: { command: 'solid', line: 1, column: 8, completed: 0, cause: '/private', objects: { secret: 'private' } },
  }
  const { execute } = setup({ pipe: {
    validate: vi.fn().mockRejectedValue(error), execute: vi.fn().mockRejectedValue(error),
  } })
  const expected = { pipe: { code: error.code, message: error.message, command: 'solid', line: 1, column: 8, completed: 0 } }
  await expect(execute({ type: 'validatePipe', sceneId, script })).rejects.toMatchObject(expected)
  await expect(execute({ type: 'editStage', sceneId, expectedRevision: 1, operation: { type: 'executePipe', script } }))
    .rejects.toMatchObject(expected)
})

test('Pipe internal errors hide arbitrary renderer messages and nested details', async () => {
  const validate = vi.fn().mockRejectedValue({ code: 'INTERNAL_ERROR', message: '/private', details: { cause: 'secret' } })
  const { execute } = setup({ pipe: { validate, execute: vi.fn() } })
  await expect(execute({ type: 'validatePipe', sceneId: scene.sceneId, script: 'pause()' }))
    .rejects.toHaveProperty('pipe', { code: 'INTERNAL_ERROR' })
})

test('Pipe exposes known worker failures but keeps arbitrary causes private', async () => {
  const failure = (reason: string) => ({
    code: 'RESOURCE_LOAD_FAILED', message: 'Could not evaluate the solid', details: { cause: { reason } },
  })
  const validate = vi.fn().mockRejectedValueOnce(failure('Error: Modeling timed out')).mockRejectedValueOnce(failure('/private'))
  const { execute } = setup({ pipe: { validate, execute: vi.fn() } })
  const command = { type: 'validatePipe' as const, sceneId: scene.sceneId, script: 's = solid("result = box(1,1,1)")' }
  await expect(execute(command)).rejects.toHaveProperty('pipe.message', 'Modeling timed out')
  await expect(execute(command)).rejects.toHaveProperty('pipe.message', 'Could not evaluate the solid')
})

test('model inspection keeps source identity, semantic anchors, stable refs and paged control data', async () => {
  const sceneId = scene.sceneId
  const objectId = 'model:Wall'
  const sources = { depth: 2, units: 931, parts: [{ key: 'Door', sourceId: 'original' }], issue: 'SOURCE_CHANGED' }
  const diagnostics = { solid: false, boundary: [4], nonManifold: [5], intersections: [[6, 7]], incomplete: true }
  const face = { id: 6, vertices: [1, 2, 3], material: 2, uv: [[0, 0], [0, 1], [1, 0]], source: 'Door' }
  const anchors = [0, 0, 0, 1, 0, 0, 0, 1, 0]
  const faces = [{ id: 6, owner: 'result', role: 'face-6', triangles: 1, anchors }]
  const modifier = { id: 'op1', kind: 'meshEdit', op: 'fill', enabled: true, anchors, refs: ['a', 'b', 'c'] }
  const linkedBoolean = { id: 'op2', kind: 'boolean', operation: 'difference', enabled: true,
    triangleCount: 12, source: JSON.stringify(['Tool', 'tool-uid']), triangles: [1, 2, 3] }
  const snapshotBoolean = { id: 'op3', kind: 'boolean', operation: 'union', enabled: false, triangleCount: 6 }
  const inspect = vi.fn()
    .mockRejectedValueOnce({ code: 'OBJECT_NOT_FOUND', message: 'Native solid not mounted' })
    .mockRejectedValueOnce({ code: 'INVALID_STATE', message: 'No exact solid available', details: { reason: 'loading' } })
    .mockResolvedValue({
    revision: 3, inputHash: 'hash', stats: { vertices: 3, edges: 3, faces: 1, triangles: 1 },
    placementId: 'placed', sourceId: 'base', sources, warnings: ['invalid:op1'], totalFaces: 1, faces,
    modifiers: [{ ...modifier, asset: 'private' }, linkedBoolean, snapshotBoolean],
    topology: { mesh: { generation: 8, vertices: [{ id: 1, position: [0, 0, 0], color: [1, 0, 0, 1] }],
      edges: [{ id: 4, vertices: [1, 2], seam: true }], faces: [face] }, diagnostics },
  })
  const get = vi.fn().mockResolvedValueOnce({ mounted: false }).mockResolvedValue({ mounted: true })
  const { execute } = setup({
    objects: { get } as unknown as WorkbenchApi['objects'],
    modeling: { inspect } as unknown as WorkbenchApi['modeling'],
  })
  const result = await execute({ type: 'inspectModel', sceneId, objectId, topology: true, faces: true, limit: 1 })
  expect(get).toHaveBeenCalledTimes(2)
  expect(inspect).toHaveBeenCalledTimes(3)
  expect(inspect).toHaveBeenCalledWith({ objectId, topology: true, offset: 0, limit: 1 })
  expect(result).toMatchObject({ placementId: 'placed', sourceId: 'base', sources, warnings: ['invalid:op1'],
    faces, totalFaces: 1,
    topology: { generation: 8, diagnostics, faces: [face], edges: [{ seam: true }], vertices: [{ color: [1, 0, 0, 1] }] } })
  if (result.type !== 'inspectModel') throw new Error('Unexpected inspection result')
  expect(result.modifiers[0]).toMatchObject(modifier)
  expect(result.modifiers[1]).toEqual({
    id: 'op2', kind: 'boolean', operation: 'difference', enabled: true, triangleCount: 12,
    linked: true, operand: 'model:Tool',
  })
  expect(result.modifiers[1]).not.toHaveProperty('source')
  expect(result.modifiers[1]).not.toHaveProperty('triangles')
  expect(result.modifiers[2]).toEqual({
    id: 'op3', kind: 'boolean', operation: 'union', enabled: false, triangleCount: 6, linked: false,
  })
  expect(result).not.toHaveProperty('modifiers.0.asset')
  expect(await execute({ type: 'inspectModel', sceneId, objectId })).not.toHaveProperty('faces')
})

test('selectModels replaces the exact participants only on the inspected revision', async () => {
  const objectIds = ['model:Wall', 'model:Door']
  const selectObjects = vi.fn().mockResolvedValue({ objectIds })
  const { execute } = setup({
    scene: { getSnapshot: async () => ({ revision: 5, objects: [] }) },
    selection: { selectObjects } as unknown as WorkbenchApi['selection'],
    objects: { get: async () => ({ mounted: true }) } as unknown as WorkbenchApi['objects'],
  })
  const operation = { type: 'selectModels', objectIds }
  const select = (expectedRevision: number) => execute(parseCameraAgentCommand({
    type: 'editStage', sceneId: scene.sceneId, expectedRevision, operation,
  }))
  await expect(select(4)).rejects.toMatchObject({ code: 'REVISION_CONFLICT' })
  expect(selectObjects).not.toHaveBeenCalled()
  await expect(select(5)).resolves.toMatchObject({ operation, revision: 5 })
  expect(selectObjects).toHaveBeenCalledExactlyOnceWith({ mode: 'replace', objectIds })
})

test('SDK failures preserve bounded source and target diagnostics across direct and Pipe edits', async () => {
  const failure = { code: 'REVISION_CONFLICT', details: { field: 'expectedGeneration', targetIndex: 1, currentHash: 'private' } }
  const applyMulti = vi.fn().mockRejectedValueOnce(failure).mockRejectedValueOnce({
    code: 'INVALID_ARGUMENT', details: { reason: 'INVALID_GEOMETRY', detail: 'Missing or ambiguous reference at anchor 1' },
  })
  const { execute, flushState } = setup({
    modeling: { applyMulti } as unknown as WorkbenchApi['modeling'],
    pipe: { execute: vi.fn().mockRejectedValue({ code: 'INVALID_STATE', details: {
      cause: { reason: 'AMBIGUOUS_SOURCE', key: 'private' }, command: 'meshSeparate', completed: 1,
    } }), validate: vi.fn() },
  })
  const edit = (operation: unknown) => execute(parseCameraAgentCommand({
    type: 'editStage', sceneId: scene.sceneId, expectedRevision: 3, operation,
  }))
  const targets = ['model:Wall', 'model:Door'].map(objectId => ({
    objectId, expectedInputHash: 'old', expectedGeneration: 2,
    ops: [{ op: 'bevel', edges: [4, 5], amount: 0.02, segments: 4, profile: 0.5 }],
  }))
  await expect(edit({ type: 'editMeshes', targets })).rejects.toHaveProperty('pipe', {
    code: 'REVISION_CONFLICT', reason: 'GENERATION_MISMATCH', targetIndex: 1,
  })
  expect(applyMulti).toHaveBeenCalledExactlyOnceWith({ expectedRevision: 3, targets })
  await expect(edit({ type: 'editMeshes', targets })).rejects.toHaveProperty('pipe.reason', 'missing or ambiguous reference')
  await expect(edit({ type: 'executePipe', script: 'meshSeparate(wall)' })).rejects.toHaveProperty('pipe', {
    code: 'INVALID_STATE', command: 'meshSeparate', completed: 1, reason: 'AMBIGUOUS_SOURCE',
  })
  expect(flushState).toHaveBeenCalledTimes(1)
})

test('cold model inspection never retries a failed evaluation or an aborted request', async () => {
  const unavailable = { code: 'INVALID_STATE', message: 'No exact solid available' }
  const inspect = vi.fn().mockRejectedValueOnce({ ...unavailable, details: { reason: 'failed' } })
  const { execute, controller } = setup({
    modeling: { inspect } as unknown as WorkbenchApi['modeling'],
    objects: { get: async () => ({ mounted: true }) } as unknown as WorkbenchApi['objects'],
  })
  const command = { type: 'inspectModel', sceneId: scene.sceneId, objectId: 'model:Wall' } as const
  await expect(execute(command)).rejects.toMatchObject({ code: 'CONTEXT_CHANGED' })
  expect(inspect).toHaveBeenCalledTimes(1)
  inspect.mockImplementationOnce(async () => {
    controller.abort()
    throw { ...unavailable, details: { reason: 'loading' } }
  })
  await expect(execute(command)).rejects.toMatchObject({ code: 'ABORTED' })
  expect(inspect).toHaveBeenCalledTimes(2)
})

test('inspectModel allows a 30 s cold start and shares the 35 s budget across mounting and evaluation', async () => {
  vi.useFakeTimers()
  try {
    const command = { type: 'inspectModel', sceneId: scene.sceneId, objectId: 'model:Wall' } as const
    const started = performance.now()
    const get = vi.fn(async () => ({ mounted: performance.now() - started >= 16_000 }))
    const inspect = vi.fn(async () => {
      if (performance.now() - started < 30_000) throw { code: 'OBJECT_NOT_FOUND', message: 'Native solid not mounted' }
      return { objectId: String(command.objectId), revision: 4, inputHash: 'ready', modifiers: [],
        stats: { vertices: 8, edges: 12, faces: 6, triangles: 12 } }
    })
    const { execute } = setup({
      objects: { get } as unknown as WorkbenchApi['objects'],
      modeling: { inspect } as unknown as WorkbenchApi['modeling'],
    })
    const ready = expect(execute(command)).resolves.toMatchObject({ inputHash: 'ready' })
    await vi.advanceTimersByTimeAsync(31_000)
    await ready
    inspect.mockRejectedValue({ code: 'OBJECT_NOT_FOUND', message: 'Native solid not mounted' })
    const expired = expect(execute(command)).rejects.toMatchObject({ code: 'STAGE_OBJECT_UNAVAILABLE' })
    await vi.advanceTimersByTimeAsync(35_100)
    await expired
    inspect.mockResolvedValue({ objectId: 'model:Wrong', revision: 4, inputHash: 'wrong', modifiers: [],
      stats: { vertices: 8, edges: 12, faces: 6, triangles: 12 } })
    await expect(execute(command)).rejects.toMatchObject({ code: 'COMMAND_FAILED' })
  } finally {
    vi.useRealTimers()
  }
})

test('single-player updateMaterial maps colors, scalars and texture clears to the first material slot', async () => {
  const objectId = 'model:Chair'
  const list = vi.fn().mockResolvedValue([{ slotId: 'slot-body', slotKey: 'body', meshName: 'Chair', materialName: 'Wood', values: {} }])
  const update = vi.fn().mockResolvedValue({ revision: 8 })
  const get = vi.fn().mockResolvedValue({ mounted: true })
  const { execute } = setup({
    objects: { get } as unknown as WorkbenchApi['objects'],
    materials: { list, update } as unknown as WorkbenchApi['materials'],
  })
  const operation = {
    type: 'updateMaterial', objectId, color: '#a1b2c3', metalness: 0.2, roughness: 0.8,
    opacity: 0.9, transmission: 0.1, ior: 1.45, mapBlobId: 'texture-1', normalMapBlobId: null,
    roughnessMapBlobId: '', metalnessMapBlobId: 'texture-2', emissiveMapBlobId: 'texture-3',
  } as const
  await expect(execute(parseCameraAgentCommand({
    type: 'editStage', sceneId: scene.sceneId, expectedRevision: 7, operation,
  }))).resolves.toEqual({ type: 'editStage', sceneId: scene.sceneId, revision: 8, operation })
  expect(get).toHaveBeenCalledExactlyOnceWith({ objectId })
  expect(list).toHaveBeenCalledExactlyOnceWith({ objectId })
  expect(update).toHaveBeenCalledExactlyOnceWith({
    objectId, slotId: 'slot-body', expectedRevision: 7,
    values: {
      color: '#a1b2c3', metalness: 0.2, roughness: 0.8, opacity: 0.9, transmission: 0.1, ior: 1.45,
      mapBlobId: 'texture-1', normalMapBlobId: '', roughnessMapBlobId: '',
      metalnessMapBlobId: 'texture-2', emissiveMapBlobId: 'texture-3',
    },
  })

  const scalarOnly = { type: 'updateMaterial', objectId, roughness: 0.25 } as const
  await expect(execute(parseCameraAgentCommand({
    type: 'editStage', sceneId: scene.sceneId, expectedRevision: 8, operation: scalarOnly,
  }))).resolves.toMatchObject({ revision: 8, operation: scalarOnly })
  expect(update).toHaveBeenLastCalledWith({
    objectId, slotId: 'slot-body', expectedRevision: 8, values: { roughness: 0.25 },
  })
})

test('single-player updateMaterial rejects objects without a material slot before writing', async () => {
  const objectId = 'model:Bare'
  const list = vi.fn().mockResolvedValue([])
  const update = vi.fn()
  const { execute } = setup({
    objects: { get: async () => ({ mounted: true }) } as unknown as WorkbenchApi['objects'],
    materials: { list, update } as unknown as WorkbenchApi['materials'],
  })
  await expect(execute(parseCameraAgentCommand({
    type: 'editStage', sceneId: scene.sceneId, expectedRevision: 3,
    operation: { type: 'updateMaterial', objectId, color: '#ffffff' },
  }))).rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
  expect(list).toHaveBeenCalledWith({ objectId })
  expect(update).not.toHaveBeenCalled()
})

test('single-player Agent applies 1000 sequential transform edits with monotonically increasing revisions', async () => {
  const objectId = 'model:Film'
  const revisions: number[] = []
  const update = vi.fn(async ({ expectedRevision }: { expectedRevision: number }) => {
    revisions.push(expectedRevision)
    return { revision: expectedRevision + 1 }
  })
  const { execute, flushState } = setup({
    objects: { get: async () => ({ mounted: true }), update } as unknown as WorkbenchApi['objects'],
  })
  const count = 1000
  for (let index = 0; index < count; index++) {
    const operation = {
      type: 'transformModel', objectId,
      transform: { position: { x: index, y: 0, z: 0 } },
    } as const
    const result = await execute(parseCameraAgentCommand({
      type: 'editStage', sceneId: scene.sceneId, expectedRevision: index, operation,
    }))
    expect(result).toMatchObject({ revision: index + 1, operation })
  }
  expect(update).toHaveBeenCalledTimes(count)
  expect(revisions).toEqual(Array.from({ length: count }, (_, index) => index))
  expect(update).toHaveBeenLastCalledWith({
    objectId, expectedRevision: count - 1, props: { position: { x: count - 1, y: 0, z: 0 } },
  })
  expect(flushState).not.toHaveBeenCalled()
})
