import { describe, expect, it } from 'vitest'
import { parseCameraAgentCommand, parseCameraAgentResult } from '../src/camera-agent.js'

describe('Camera Studio Agent contract', () => {
  it('validates native model baking and requires a saved asset in the result', () => {
    const operation = { type: 'bakeModel', objectId: 'model:Chair', name: 'Chair', frame: 0 }
    const command = { type: 'editStage', sceneId: 'stage_abc', expectedRevision: 2, operation }
    expect(parseCameraAgentCommand(command)).toEqual(command)
    for (const frame of [-1, 0.5]) {
      expect(() => parseCameraAgentCommand({ ...command, operation: { ...operation, frame } })).toThrow()
    }
    const result = { type: 'editStage', sceneId: 'stage_abc', revision: 2, operation }
    expect(() => parseCameraAgentResult(result)).toThrow()
    expect(parseCameraAgentResult({ ...result, operation: { ...operation, assetId: 'chair' } }))
      .toMatchObject({ operation: { assetId: 'chair' } })
  })

  it('validates action channels, camera path units and seat measurement inputs', () => {
    const action = { type: 'getAction', sceneId: 'stage_abc', objectId: 'model:Actor', clipId: 'clip', timeMs: 20 }
    expect(() => parseCameraAgentCommand(action)).toThrow()
    expect(parseCameraAgentCommand({ ...action, channel: { kind: 'bone', boneName: 'Arm' } })).toMatchObject(action)
    const edit = { type: 'editStage', sceneId: 'stage_abc', expectedRevision: 2 }
    expect(() => parseCameraAgentCommand({ ...edit, operation: { type: 'setActionKeyframe', objectId: 'model:Actor', clipId: 'clip', timeMs: 0,
      assignment: { channel: { kind: 'quaternion' }, value: { x: 0, y: 0, z: 0, w: 0 } } } })).toThrow()
    expect(() => parseCameraAgentCommand({ ...edit, operation: { type: 'bindCameraPath', objectId: 'camera:One', pathId: 'path:One', progress: 1.1 } })).toThrow()
    expect(() => parseCameraAgentCommand({ type: 'measureSeatContact', sceneId: 'stage_abc', characterId: 'model:Actor', seatId: 'camera:One' })).toThrow()
    expect(() => parseCameraAgentCommand({ type: 'measureSeatContact', sceneId: 'stage_abc', characterId: 'model:Actor', seatId: 'model:Actor' })).toThrow()
  })
  it('validates animation sampling times and resource-specific parameters', () => {
    const query = { type: 'listResources', sceneId: 'stage_abc', kind: 'animationFrames',
      animationAssetId: 'walk', timesSeconds: [0, 0.5, 1] }
    expect(parseCameraAgentCommand(query)).toEqual(query)
    for (const change of [
      { animationAssetId: undefined }, { timesSeconds: [] }, { timesSeconds: [1, 0] },
      { timesSeconds: Array.from({ length: 9 }, (_, i) => i) }, { objectId: 'model:Actor' },
    ]) expect(() => parseCameraAgentCommand({ ...query, ...change })).toThrow()
    expect(() => parseCameraAgentCommand({ ...query, kind: 'animation' })).toThrow()
  })

  it.each(['local', 'fullbody'])('accepts %s IK pose edits with world-space targets', (mode) => {
    const operation = {
      type: 'adjustPose', objectId: 'model:Actor', mode, timeSeconds: 0,
      targets: [{ pointId: 'armL', position: { x: 1, y: 2, z: 3 } }],
    }
    const command = { type: 'editStage', sceneId: 'stage_abc', expectedRevision: 2, operation }
    expect(parseCameraAgentCommand(command)).toEqual(command)
    expect(parseCameraAgentResult({ type: 'editStage', sceneId: 'stage_abc', revision: 3, operation }))
      .toMatchObject({ operation })
  })

  it('validates pose control inspection and IK target values', () => {
    const query = { type: 'listResources', sceneId: 'stage_abc', kind: 'poseControls', objectId: 'model:Actor', timeSeconds: 0 }
    expect(parseCameraAgentCommand(query)).toEqual(query)
    expect(() => parseCameraAgentCommand({ ...query, objectId: undefined })).toThrow()
    expect(() => parseCameraAgentCommand({ ...query, timeSeconds: undefined })).toThrow()
    const command = {
      type: 'editStage', sceneId: 'stage_abc', expectedRevision: 2,
      operation: { type: 'adjustPose', objectId: 'model:Actor', mode: 'local', timeSeconds: 0, targets: [{ pointId: 'armL' }] },
    }
    expect(() => parseCameraAgentCommand(command)).toThrow()
    expect(() => parseCameraAgentCommand({
      ...command, operation: { ...command.operation, targets: [{ pointId: 'armL', quaternion: { x: 0, y: 0, z: 0, w: 0 } }] },
    })).toThrow()
  })

  it('accepts a scene-scoped camera transform and an unscoped inspection', () => {
    const update = {
      type: 'updateCamera',
      sceneId: 'stage_abc',
      objectId: 'camera:Camera 1',
      position: { x: 1, y: 2, z: 3 },
      expectedRevision: 2,
    }
    expect(parseCameraAgentCommand(update)).toEqual(update)
    expect(parseCameraAgentCommand({ type: 'inspect' })).toEqual({ type: 'inspect' })
  })

  it.each([
    { type: 'createCamera' },
    { type: 'updateCamera', sceneId: 'stage_abc', objectId: 'model:Camera 1', position: { x: 1, y: 2, z: 3 } },
    { type: 'updateCamera', sceneId: 'stage_abc', objectId: 'camera:Camera 1' },
    { type: 'exportStill', sceneId: 'stage_abc', path: '/tmp/saved.png' },
    { type: 'exportVideo', sceneId: 'stage_abc', range: { startMs: 20, endMs: 10 } },
    { type: 'objects.delete', sceneId: 'stage_abc', objectId: 'camera:Camera 1' },
  ])('rejects malformed or unregistered commands %j', (command) => {
    expect(() => parseCameraAgentCommand(command)).toThrow()
  })

  it.each(['model:Chair', 'path:Orbit', 'anchor:Door', 'camera:Camera 1'])(
    'accepts a revision-guarded deletion and receipt for %s',
    (objectId) => {
      const command = {
        type: 'editStage', sceneId: 'stage_abc', expectedRevision: 2,
        operation: { type: 'deleteObject', objectId },
      }
      const receipt = { type: command.type, sceneId: command.sceneId, revision: 3, operation: command.operation }
      expect(parseCameraAgentCommand(command)).toEqual(command)
      expect(parseCameraAgentResult(receipt)).toEqual(receipt)
      expect(() => parseCameraAgentCommand({ ...command, expectedRevision: undefined })).toThrow()
      expect(() => parseCameraAgentCommand({ ...command, operation: { ...command.operation, objectId: 'asset:Chair' } })).toThrow()
    },
  )

  it('validates canceled and saved receipts without accepting absolute paths or data', () => {
    expect(parseCameraAgentResult({ type: 'exportStill', sceneId: 'stage_abc', status: 'canceled' }))
      .toEqual({ type: 'exportStill', sceneId: 'stage_abc', status: 'canceled' })
    expect(() => parseCameraAgentResult({
      type: 'exportStill', sceneId: 'stage_abc', status: 'saved', fileName: '/tmp/image.png',
    })).toThrow()
    expect(() => parseCameraAgentResult({
      type: 'exportVideo', sceneId: 'stage_abc', status: 'saved', fileName: 'image.mp4', bytes: [1, 2],
    })).toThrow()
  })

  it('validates the name and identity of a scene object rename and its receipt', () => {
    const operation = { type: 'renameObject', objectId: 'model:Chair', name: '窗边椅' }
    const command = { type: 'editStage', sceneId: 'stage_abc', expectedRevision: 2, operation }
    expect(parseCameraAgentCommand({ ...command, operation: { ...operation, name: '  窗边椅  ' } })).toEqual(command)
    expect(parseCameraAgentResult({ type: command.type, sceneId: command.sceneId, revision: 3, operation }))
      .toMatchObject({ operation, revision: 3 })
    for (const invalid of [{ name: ' ' }, { name: '长'.repeat(121) }, { objectId: 'asset:Chair' }]) {
      expect(() => parseCameraAgentCommand({ ...command, operation: { ...operation, ...invalid } })).toThrow()
    }
  })

  it('accepts grouped objects, revision-guarded changes, and a scene inspection with membership', () => {
    const objectIds = ['model:Chair 1', 'model:Chair 2']
    const group = { groupId: 'chairs', name: 'Chair row', objectIds }
    const base = { type: 'editStage', sceneId: 'stage_abc', expectedRevision: 2 }
    const operations = [
      { type: 'createGroup', name: group.name, objectIds },
      { type: 'updateGroup', groupId: group.groupId, name: 'Audience chairs' },
      { type: 'updateGroup', groupId: group.groupId, objectIds: [objectIds[0]] },
      { type: 'updateGroup', groupId: group.groupId, objectIds: [] },
      { type: 'transformGroup', groupId: group.groupId, translation: { x: 1, y: 0, z: 0 }, scale: 0.75 },
      { type: 'deleteGroup', groupId: group.groupId },
    ]
    for (const operation of operations) {
      const command = { ...base, operation }
      expect(parseCameraAgentCommand(command)).toEqual(command)
      const receipt = {
        type: base.type, sceneId: base.sceneId, revision: 3, operation: { ...operation, groupId: group.groupId },
      }
      expect(parseCameraAgentResult(receipt)).toEqual(receipt)
    }
    const inspect = {
      type: 'inspect', sceneId: base.sceneId, revision: 3, name: 'Hall', activeCameraId: null, cameras: [], groups: [group],
    }
    expect(parseCameraAgentResult(inspect)).toEqual(inspect)

    for (const operation of [
      { type: 'createGroup', name: group.name, objectIds: ['model:Chair 1', 'model:Chair 1'] },
      { type: 'createGroup', name: group.name, objectIds: ['model:Chair 1'] },
      { type: 'updateGroup', groupId: group.groupId },
      { type: 'updateGroup', groupId: group.groupId, objectIds: ['model:Chair 1', 'model:Chair 1'] },
      { type: 'transformGroup', groupId: group.groupId },
      { type: 'transformGroup', groupId: group.groupId, scale: -1 },
    ]) {
      expect(() => parseCameraAgentCommand({ ...base, operation })).toThrow()
    }
  })

  it('accepts pose searches and distinct default and timed pose edits', () => {
    const sceneId = 'stage_abc'
    const objectId = 'model:Y Bot'
    const search = { type: 'listResources', sceneId, kind: 'pose', objectId, query: 'sit' }
    expect(parseCameraAgentCommand(search)).toEqual(search)
    expect(parseCameraAgentCommand({ ...search, query: undefined, poseAssetId: 'pose-sit' }))
      .toMatchObject({ kind: 'pose', poseAssetId: 'pose-sit' })

    const operations = [
      { type: 'applyPose', objectId, assetId: 'pose-sit' },
      { type: 'applyCustomPose', objectId, timeSeconds: 0, basePoseAssetId: 'pose-sit',
        bones: [{ name: 'mixamorigRightForeArm', rotation: [0, 0, 0.6, 0.8] }] },
    ]
    for (const operation of operations) {
      expect(parseCameraAgentCommand({ type: 'editStage', sceneId, expectedRevision: 2, operation })).toMatchObject({ operation })
      expect(parseCameraAgentResult({ type: 'editStage', sceneId, revision: 3, operation })).toMatchObject({ operation })
    }
  })

  it.each([
    [], [{ name: 'Arm' }], [{ name: '__proto__', position: [0, 1, 0] }],
    [{ name: 'Arm', rotation: [0, 0, 0, 0] }], [{ name: 'Arm', rotation: [1, 2, 3] }],
    [{ name: 'Arm', position: [0, 1, 0] }, { name: 'Arm', rotation: [0, 0, 0, 1] }],
  ].map((bones) => ({ bones })))('rejects unusable custom bone transforms $bones', ({ bones }) => {
    expect(() => parseCameraAgentCommand({ type: 'editStage', sceneId: 'stage_abc', expectedRevision: 2,
      operation: { type: 'applyCustomPose', objectId: 'model:Y Bot', bones },
    })).toThrow()
  })
})

describe('DreamBird 2.4 stage protocol', () => {
  const edit = (operation: object) => parseCameraAgentCommand({
    sceneId: 'scene1', type: 'editStage', expectedRevision: 5, operation,
  })
  const target = { objectId: 'model:A', expectedInputHash: 'hash', expectedGeneration: 1, ops: [{ op: 'gridFill', edges: [1,2,3,4] }] }
  it('validates each mesh before any batch write', () => {
    const batch = (second: object) => edit({ type: 'editMeshes', targets: [target, { ...target, objectId: 'model:B', ...second }] })
    expect(batch({ ops: [{ op: 'bridge', edges: [1,2,3,4,5,6] }] })).toHaveProperty('operation.type', 'editMeshes')
    for (const invalid of [
      { objectId: target.objectId }, { expectedGeneration: undefined }, { expectedInputHash: '' },
      { ops: [{ op: 'separate', mode: 'loose' }] }, { ops: [{ op: 'bevel', amount: -1, edges: [1] }] },
      { ops: [{ op: 'polyline', closed: true, points: [[0,0,0],[1,0,0]] }] },
    ]) expect(() => batch(invalid)).toThrow()
  })
  it('keeps legacy keys and returns optional component curves', () => {
    const key = { timeMs: 0, value: { x: 0, y: 1, z: 2 } }
    const curve = { interpolation: 'bezier', handles: [0.2, -1, 0.8, 1] }
    const result = { type: 'getAction', sceneId: 'scene1', objectId: 'model:A', clipId: 'walk', actionId: null,
      durationMs: 1000, sourceInMs: 0, sourceOutMs: 1000, referenceCount: 1, canApplyToAll: false,
      availableChannels: [{ kind: 'position' }], channels: [{ kind: 'position', keys: [
        { ...key, componentCurves: { 'position.x': curve } }, { ...key, timeMs: 500 },
      ] }] }
    expect(parseCameraAgentResult(result)).toEqual(result)
    expect(() => edit({ type: 'setClipBlend', objectId: 'model:A', clipId: 'clip', influence: 2 })).toThrow()
  })
})
