import { describe, expect, it } from 'vitest'
import { cameraCommandTimeoutMs, matchesStageEdit, parseCameraAgentCommand, parseCameraAgentResult } from '../src/camera-agent.js'

describe('Camera Studio Agent contract', () => {
  it('preserves SDK modeling plans for both Scene Pipe validation and execution', () => {
    const sceneId = 'stage'
    const script = 'part = mesh() | bevel(0.04)'
    const request = parseCameraAgentCommand({ type: 'validatePipe', sceneId, script })
    const execute = parseCameraAgentCommand({
      type: 'editStage', sceneId, expectedRevision: 6, operation: { type: 'executePipe', script },
    })
    const modelingPlans = [{
      scope: 'scene', revision: 6, target: 'part', reason: 'object depends on earlier pipe writes',
    }]
    const plan = { steps: 2, assetIds: [], modelingPlans }
    const validation = { type: request.type, sceneId, revision: 6, ...plan }
    const receipt = { type: execute.type, sceneId, revision: 7, operation: {
      type: 'executePipe', ...plan, objects: { part: 'model:Part' }, stripIds: [], clipIds: [], jobIds: [],
    } }
    expect(parseCameraAgentResult(validation, request)).toEqual(validation)
    expect(parseCameraAgentResult(receipt, execute)).toEqual(receipt)
    expect(() => parseCameraAgentResult({ ...validation, modelingPlans: ['invalid'] }, request)).toThrow()
    expect(cameraCommandTimeoutMs(request)).toBe(120_000)
    expect(cameraCommandTimeoutMs(execute)).toBe(cameraCommandTimeoutMs(request))
  })

  it('keeps partial animation timing, the playback curve and a moved clip start across the contract', () => {
    const request = { type: 'editStage', sceneId: 'stage', expectedRevision: 6 }
    const receipt = { type: 'editStage', sceneId: request.sceneId, revision: 7 }
    const objectId = 'model:Actor'
    const trackId = 'track'
    const clipId = 'clip'
    const update = { type: 'updateAnimationClip', objectId, clipId }
    const insert = { type: 'insertAnimationClip', objectId, trackId, assetId: 'walk',
      startMs: 0, sourceInMs: 100, sourceOutMs: 900, repeat: 1 }
    const move = { type: 'moveAnimationClip', objectId, clipId, trackId }
    const playbackCurve = [0.1, 0.3, 0.8, 1]
    const changes = [{ startMs: 0 }, { sourceInMs: 100 }, { sourceOutMs: 900 }, { repeat: 2 },
      { playbackCurve }, { playbackCurve: [0, 0, 1, 1] }]
    for (const change of changes) {
      const command = parseCameraAgentCommand({ ...request, operation: { ...update, ...change } })
      const result = { ...receipt, operation: { ...update, ...change } }
      expect(parseCameraAgentResult(result, command)).toEqual(result)
      expect(() => parseCameraAgentResult({ ...receipt, operation: update }, command)).toThrow('COMMAND_FAILED')
    }
    const moveCommand = parseCameraAgentCommand({ ...request, operation: { ...move, startMs: 0 } })
    const moveReceipt = { ...receipt, operation: { ...move, startMs: 0 } }
    expect(parseCameraAgentResult(moveReceipt, moveCommand)).toEqual(moveReceipt)
    expect(() => parseCameraAgentResult({ ...receipt, operation: move }, moveCommand)).toThrow('COMMAND_FAILED')
    expect(parseCameraAgentCommand({ ...request, operation: move })).toMatchObject({ operation: move })

    const insertCommand = parseCameraAgentCommand({ ...request, operation: { ...insert, playbackCurve } })
    const insertReceipt = { ...receipt, operation: { ...insert, playbackCurve, clipId } }
    expect(parseCameraAgentResult(insertReceipt, insertCommand)).toEqual(insertReceipt)
    expect(() => parseCameraAgentResult({ ...receipt, operation: { ...insert, clipId } }, insertCommand)).toThrow('COMMAND_FAILED')
    expect(parseCameraAgentCommand({ ...request, operation: insert })).toMatchObject({ operation: insert })

    const { assetId, startMs, sourceInMs, sourceOutMs, repeat } = insert
    const clip = { id: clipId, assetId, startMs, sourceInMs, sourceOutMs, repeat, playbackCurve }
    const tracks = { type: 'listResources', sceneId: request.sceneId, kind: 'animationTracks',
      entries: [{ id: trackId, label: 'Bone', clips: [clip] }] }
    expect(parseCameraAgentResult(tracks)).toEqual(tracks)
    for (const operation of [update, { ...update, sourceInMs: 2, sourceOutMs: 1 }, { ...update, sourceOutMs: 0 },
      { ...update, repeat: 0 },
      { ...update, playbackCurve: [0, 0, 1] }, { ...update, playbackCurve: [0, -0.1, 1, 1] },
      { ...update, playbackCurve: [1.1, 0, 1, 1] }, { ...update, playbackCurve: [0, 0, Infinity, 1] },
      { ...insert, sourceInMs: undefined }, { ...insert, sourceOutMs: 0 }, { ...move, startMs: -1 }]) {
      expect(() => parseCameraAgentCommand({ ...request, operation })).toThrow()
    }
  })

  it('binds geometry receipts to the requested action, mesh and source hash', () => {
    const command = { type: 'editStage', sceneId: 'stage', expectedRevision: 6 }
    const operation = { type: 'editGeometry', action: 'convertTopology', objectId: 'model:Panel', expectedInputHash: 'before' }
    const request = parseCameraAgentCommand({ ...command, operation })
    expect(cameraCommandTimeoutMs(request)).toBe(120_000)
    const result = (patch: object) => parseCameraAgentResult({
      type: command.type, sceneId: command.sceneId, revision: 7,
      operation: { ...operation, ...patch, warnings: [], inputHash: 'after', stats: { vertices: 8, edges: 12, faces: 6, triangles: 12 } },
    }, request)
    expect(result({}).type).toBe('editStage')
    for (const mismatch of [{ action: 'applyModifiers' }, { objectId: 'model:Twin' }, { expectedInputHash: 'other' }]) {
      expect(() => result(mismatch)).toThrow()
    }
    expect(() => parseCameraAgentCommand({ ...command, operation: { ...operation, action: 'delete' } })).toThrow()
  })

  it('checks point edits, generated IDs, anchor parenting and aim targets at both boundaries', () => {
    const command = { type: 'editStage', sceneId: 'stage', expectedRevision: 6 }
    const receipt = { type: 'editStage', sceneId: 'stage', revision: 7 }
    const pathId = 'path:Route'
    const insert = { type: 'editPath', pathId, edit: { kind: 'insert', pointKey: 'P1' } }
    const parent = { type: 'setAnchorParent', objectId: 'anchor:A', parent: 'model:Actor' }
    const aim = { type: 'setCameraAim', objectId: 'camera:Shot', target: 'anchor:A' }
    for (const [operation, correct, forged] of [
      [insert, { ...insert, createdPointKey: 'P3' }, { ...insert, createdPointKey: 'P3', pathId: 'path:Other' }],
      [parent, parent, { ...parent, parent: null }], [aim, aim, { ...aim, target: 'anchor:B' }],
    ]) {
      const request = parseCameraAgentCommand({ ...command, operation })
      expect(parseCameraAgentResult({ ...receipt, operation: correct }, request).type).toBe('editStage')
      expect(() => parseCameraAgentResult({ ...receipt, operation: forged }, request)).toThrow()
    }
    for (const operation of [
      { ...insert, edit: { kind: 'update', pointKey: 'P1' } },
      { ...insert, edit: { kind: 'timing', pointKey: 'P1', u: 1.1 } },
      { ...parent, parent: parent.objectId }, { ...aim, target: 'path:Wrong' },
    ]) expect(() => parseCameraAgentCommand({ ...command, operation })).toThrow()
  })

  it('rejects invalid timeline queries and mismatched pages', () => {
    const input = { type: 'listResources', sceneId: 'abc', kind: 'timelineKeys',
      objectId: 'model:Actor', property: 'position.x', offset: 1 }
    const request = parseCameraAgentCommand(input)
    const track = { objectId: input.objectId, property: input.property, offset: 1, revision: 4 }
    const result = { type: input.type, kind: input.kind, sceneId: input.sceneId, entries: [], track }
    expect(parseCameraAgentResult(result, request)).toEqual(result)
    for (const patch of [{ property: 'pose' }, { objectId: 'model:Other' }, { offset: 2 }]) {
      expect(() => parseCameraAgentResult({ ...result, track: { ...track, ...patch } }, request)).toThrow()
    }
    for (const patch of [{ property: undefined }, { objectId: undefined }, { query: 'x' }, { kind: 'animationTracks' }]) {
      expect(() => parseCameraAgentCommand({ ...input, ...patch })).toThrow()
    }
  })

  it('binds a native timeline edit to exact keys, curve and object', () => {
    const operation = {
      type: 'editTimelineKeys', objectId: 'model:Actor', property: 'pose', timesSeconds: [0, 1],
      edit: { kind: 'curve', interpolation: 'bezier', handles: [0.3, 0, 0.7, 1] },
    }
    const input = { type: 'editStage', sceneId: 'stage_abc', expectedRevision: 1, operation }
    const request = parseCameraAgentCommand(input)
    const result = { type: input.type, sceneId: input.sceneId, revision: 2, operation }
    expect(parseCameraAgentResult(result, request)).toEqual(result)
    for (const patch of [{ timesSeconds: [0] }, { property: 'position.x' }, { edit: { kind: 'delete' } }]) {
      expect(() => parseCameraAgentResult({ ...result, operation: { ...operation, ...patch } }, request)).toThrow()
    }
    for (const patch of [{ timesSeconds: [1, 1] }, { timesSeconds: [-1] }, { timesSeconds: [] },
      { property: 'pose.invalid' }, { edit: { kind: 'move', deltaSeconds: 0 } },
      { edit: { ...operation.edit, handles: [0, 1, 2, 3] } }]) {
      expect(() => parseCameraAgentCommand({ ...input, operation: { ...operation, ...patch } })).toThrow()
    }
  })

  it('binds cross-track edits to unique tracks, one total key budget and the exact receipt', () => {
    const first = { objectId: 'model:Actor', property: 'position.x', timesSeconds: [1, 2] }
    const second = { ...first, property: 'position.y', timesSeconds: [2] }
    const third = { ...first, objectId: 'model:Other' }
    const operation = { ...first, type: 'editTimelineKeys', additionalTracks: [second, third], edit: { kind: 'move', deltaSeconds: 1 } }
    const input = { type: 'editStage', sceneId: 'stage_abc', expectedRevision: 7, operation }
    const request = parseCameraAgentCommand(input)
    const result = { type: input.type, sceneId: input.sceneId, revision: 8, operation }
    expect(parseCameraAgentResult(result, request)).toEqual(result)
    const concurrentResult = { ...result, revision: 9 }
    expect(parseCameraAgentResult(concurrentResult, request)).toEqual(concurrentResult)
    for (const revision of [6, 7]) {
      expect(() => parseCameraAgentResult({ ...result, revision }, request)).toThrow('COMMAND_FAILED')
    }
    const preflight = { ...result, revision: input.expectedRevision }
    expect(parseCameraAgentResult(preflight, request, 'preflight')).toEqual(preflight)
    expect(() => parseCameraAgentResult(result, request, 'preflight')).toThrow('COMMAND_FAILED')
    for (const additionalTracks of [[third], [third, second], [second, { ...third, timesSeconds: [1] }]]) {
      expect(() => parseCameraAgentResult({ ...result, operation: { ...operation, additionalTracks } }, request)).toThrow()
      expect(() => parseCameraAgentResult({
        ...preflight, operation: { ...operation, additionalTracks },
      }, request, 'preflight')).toThrow('COMMAND_FAILED')
    }
    const timesSeconds = Array.from({ length: 510 }, (_, i) => i)
    const parse = (additionalTracks: unknown[]) => parseCameraAgentCommand({ ...input, operation: { ...operation, additionalTracks } })
    expect(() => parse([{ ...second, timesSeconds }])).not.toThrow()
    for (const tracks of [[], [first], [second, second], [{ ...second, timesSeconds }, third],
      [{ ...second, timesSeconds: [1, 1] }], Array.from({ length: 64 }, (_, i) => ({ ...second, objectId: 'model:' + i }))]) {
      expect(() => parse(tracks)).toThrow()
    }
  })

  it('binds structural, property, batch and model import receipts to the original edit', () => {
    const objectId = 'model:Box'
    const blobId = 'a'.repeat(64)
    const target = { objectId, transform: { position: { x: 1, y: 2, z: 3 } } }
    const edit = { type: 'editStage', sceneId: 'stage_abc', expectedRevision: 2 }
    const operations = [
      { type: 'duplicateObject', objectId, name: 'Twin' },
      { type: 'setParent', objectId, parentId: null },
      { type: 'updateProperty', propertyId: 'property:Key Light', path: 'intensity', value: 2 },
      { type: 'transformModels', targets: Array(65).fill(target) },
      { type: 'importModel', name: 'Chair', blobId, rig: 'static', boneCount: 0, vertexCount: 3 },
    ]
    const changes = [{ createdId: 'model:Other' }, { parentId: 'model:Other' }, { value: 4 },
      { targets: [target] }, { assetId: 'other' }]
    for (const [i, operation] of operations.entries()) {
      const request = parseCameraAgentCommand({ ...edit, operation })
      const receipt = { ...operation, ...(i === 0 && { createdId: 'model:Twin' }),
        ...(i === 4 && { assetId: 'model-' + blobId }) }
      const result = { type: 'editStage', sceneId: edit.sceneId, revision: 3, operation: receipt }
      expect(parseCameraAgentResult(result, request)).toEqual(result)
      expect(() => parseCameraAgentResult({ ...result, operation: { ...receipt, ...changes[i] } }, request)).toThrow()
    }
    for (const operation of [
      { ...operations[0], name: 'a/b' }, { ...operations[1], parentId: objectId },
      { ...operations[2], path: '__proto__.foo' }, { ...operations[2], value: Infinity },
      { ...operations[3], targets: [] }, { ...operations[3], targets: Array(1025).fill(target) },
      { ...operations[4], blobId: '../a' },
    ]) expect(() => parseCameraAgentCommand({ ...edit, operation })).toThrow()
  })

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

describe('DreamBird 2.7 modeling protocol', () => {
  const sceneId = 'workshop'
  const model = { objectId: 'model:Wall', expectedInputHash: 'input', expectedGeneration: 0 }
  const other = { ...model, objectId: 'model:Frame' }
  const edit = (operation: object) => parseCameraAgentCommand({ type: 'editStage', sceneId, expectedRevision: 7, operation })
  const topology = (...ops: object[]) => edit({ ...model, type: 'editTopology', ops })

  it('guards all join participants and isolates source recovery from other changes', () => {
    const join = { op: 'join', targets: [other] }
    const separate = { op: 'separate', mode: 'sources' }
    expect(edit({ type: 'selectModels', objectIds: [model.objectId, other.objectId] })).toHaveProperty('operation.type', 'selectModels')
    expect(() => edit({ type: 'selectModels', objectIds: [model.objectId, model.objectId] })).toThrow()
    expect(topology(join)).toMatchObject({ operation: { ops: [join] } })
    expect(topology(separate)).toMatchObject({ operation: { ops: [separate] } })
    for (const targets of [[], [model], [other, other], [{ ...other, expectedGeneration: undefined }], [{ ...other, expectedInputHash: '' }]]) {
      expect(() => topology({ ...join, targets })).toThrow()
    }
    expect(() => topology(join, separate)).toThrow()
    expect(() => edit({ type: 'editMeshes', targets: [{ ...model, ops: [join] }, { ...other, ops: [separate] }] })).toThrow()
  })

  it('matches a modeling receipt to the guarded input and every nested participant', () => {
    const ops = [{ op: 'join', targets: [other] }]
    const request = topology(...ops)
    const operation = { ...model, type: 'editTopology', ops, inputHash: 'changed', generation: 2,
      stats: { vertices: 16, edges: 24, faces: 12, triangles: 24 } }
    const receipt = (changes: object) => parseCameraAgentResult({
      type: 'editStage', sceneId, revision: 8, operation: { ...operation, ...changes },
    }, request)
    expect(receipt({})).toHaveProperty('operation.generation', 2)
    for (const change of [
      { expectedGeneration: 1 }, { expectedInputHash: 'stale' },
      { ops: [{ op: 'join', targets: [{ ...other, objectId: 'model:Other' }] }] },
      { ops: [{ op: 'separate', mode: 'sources' }] },
    ]) expect(() => receipt(change)).toThrow('COMMAND_FAILED')
  })

  it('retains reference recovery, modifier paths, semantic faces and detailed topology diagnostics', () => {
    const anchors = [0, 0, 0, 1, 0, 0]
    const modifier = { id: 'op1', kind: 'meshEdit', enabled: true, op: 'knife', anchors }
    const longRef = 'box:1' + Array.from({ length: 18 }, (_, i) => '/op' + (i + 1) + ':linearArray:2').join('')
    const ops = [{ op: 'append', modifier }, { op: 'reselect', id: 'op2', anchors, refs: ['box:0', longRef] }]
    expect(edit({ type: 'editModifiers', objectId: model.objectId, expectedInputHash: model.expectedInputHash, ops }))
      .toMatchObject({ operation: { ops } })
    for (const invalid of [{ ...modifier, id: 'knife' }, { ...modifier, enabled: undefined },
      { ...modifier, refs: ['box:0', 'a'.repeat(1025)] }]) {
      expect(() => edit({ type: 'editModifiers', objectId: model.objectId, expectedInputHash: model.expectedInputHash,
        ops: [{ op: 'append', modifier: invalid }] })).toThrow()
    }
    const read = { type: 'inspectModel', sceneId, objectId: model.objectId, topology: true, faces: true, limit: 128 }
    expect(parseCameraAgentCommand(read)).toEqual(read)
    expect(() => parseCameraAgentCommand({ ...read, limit: 129 })).toThrow()
    const totals = { vertices: 3, edges: 3, faces: 1 }
    const result = { type: read.type, sceneId, objectId: model.objectId, revision: 8, inputHash: 'next',
      stats: { ...totals, triangles: 1 }, placementId: 'placement', sourceId: 'source', modifiers: [modifier,
        { id: 'op2', kind: 'boolean', operation: 'difference', enabled: true, triangleCount: 12,
          linked: true, operand: 'model:Tool' },
        { id: 'op3', kind: 'fillet', enabled: true, radius: 0.1, segments: 2, refs: ['box:0', longRef], anchors }],
      sources: { depth: 2, units: 420, parts: [{ key: 'Frame', sourceId: 'original' }], issue: 'SOURCE_CHANGED' },
      warnings: ['selection changed'], offset: 0, totalFaces: 1, faces: [{ id: 0, owner: 'mesh', role: 'face-0', triangles: 1, anchors }],
      topology: { generation: 2, offset: 0, totals, vertices: [{ id: 1, position: [0, 0, 0], color: [1, 0, 0, 1] }], edges: [],
        faces: [{ id: 7, vertices: [1, 2, 3], material: 0, source: 'source', uv: [[0, 0], [1, 0], [0, 1]] }],
        diagnostics: { solid: false, boundary: [1], nonManifold: [2], nonManifoldVertices: [1], inconsistent: [1],
          intersections: [[7, 8]], incomplete: true } } }
    expect(parseCameraAgentResult(result)).toEqual(result)
    const request = parseCameraAgentCommand(read)
    expect(cameraCommandTimeoutMs(request)).toBe(45_000)
    expect(parseCameraAgentResult(result, request)).toEqual(result)
    expect(() => parseCameraAgentResult({ ...result, offset: 1 }, request)).toThrow('COMMAND_FAILED')
    expect(() => parseCameraAgentResult({ ...result, topology: { ...result.topology, offset: 1 } }, request)).toThrow('COMMAND_FAILED')
    expect(() => parseCameraAgentResult({ ...result, faces: undefined }, request)).toThrow('COMMAND_FAILED')
    result.topology.diagnostics.intersections = [[7]]
    expect(() => parseCameraAgentResult(result)).toThrow()
  })

  it('accepts guarded Boolean modifier operations and rejects malformed parameters', () => {
    const model = { type: 'editModifiers', objectId: 'model:Wall', expectedInputHash: 'input' }
    const ops = [
      { op: 'boolean', id: 'op1', operand: 'model:Cutter', operation: 'difference', linked: true },
      { op: 'setBooleanOperand', id: 'op1', operand: 'model:Other', linked: false },
      { op: 'freeze', id: 'op1' },
      { op: 'duplicateModifier', id: 'op1', newId: 'op2' },
    ]
    expect(edit({ ...model, ops })).toMatchObject({ operation: { ops } })
    for (const invalid of [
      { op: 'boolean', id: 'op1', operand: 'model:Cutter', operation: 'cut', linked: true },
      { op: 'boolean', id: 'op1', operand: 'Cutter', operation: 'union', linked: true },
      { op: 'boolean', id: 'op1', operand: 'model:Cutter', operation: 'union' },
      { op: 'setBooleanOperand', id: 'op1', operand: 'model:Cutter', linked: 'yes' },
      { op: 'freeze', id: '1' },
      { op: 'duplicateModifier', id: 'op1', newId: 'copy' },
    ]) expect(() => edit({ ...model, ops: [invalid] })).toThrow()
  })

  it('accepts advanced operations on both batch paths and rejects invalid parameters before dispatch', () => {
    const edges = [1, 2, 3, 4, 5, 6, 7]
    const faces = [10, 11]
    const bevel = { op: 'bevel', edges, amount: 0.1, segments: 32, profile: 0.4 }
    const bridge = { op: 'bridge', edges, cuts: 32, twist: -1024 }
    const grid = { op: 'gridFill', edges: edges.slice(1), span: 2, offset: -2 }
    const region = { op: 'extrude', faces, mode: 'region', delta: [0, 1, 0] }
    const normal = { op: 'extrude', faces, mode: 'normal', distance: -0.1 }
    const ops = [bevel, bridge, grid, region, normal, { ...normal, mode: 'individual' }]
    expect(topology(...ops)).toMatchObject({ operation: { ops } })
    expect(edit({ type: 'editMeshes', targets: [{ ...model, ops }, { ...other, ops }] })).toHaveProperty('operation.type', 'editMeshes')
    for (const bad of [{ ...bevel, segments: 33 }, { ...bevel, profile: -1 }, { ...bridge, twist: 1025 },
      { ...bridge, cuts: -1 }, { ...grid, span: 0 }, { ...grid, offset: 2049 }, { ...region, distance: 1 }, { ...normal, distance: 0 }]) {
      expect(() => topology(bad)).toThrow()
    }
  })

  it('validates structured material updates, receipts and exact receipt matching', () => {
    const base = { type: 'editStage', sceneId: 'stage_abc', expectedRevision: 2 } as const
    const operation = {
      type: 'updateMaterial', objectId: 'model:Chair', color: '#a1B2c3', metalness: 0.2, roughness: 1,
      opacity: 0, transmission: 0.5, ior: 1.45, mapBlobId: 'texture-1', normalMapBlobId: null,
      roughnessMapBlobId: '', metalnessMapBlobId: 'metal-2', emissiveMapBlobId: 'glow-3',
    } as const
    const command = { ...base, operation }
    const receipt = { type: command.type, sceneId: command.sceneId, revision: 3, operation }
    expect(parseCameraAgentCommand(command)).toEqual(command)
    expect(parseCameraAgentResult(receipt, command)).toEqual(receipt)
    expect(matchesStageEdit(operation, receipt.operation)).toBe(true)
    for (const field of ['color', 'metalness', 'roughness', 'opacity', 'transmission', 'ior',
      'mapBlobId', 'normalMapBlobId', 'roughnessMapBlobId', 'metalnessMapBlobId', 'emissiveMapBlobId'] as const) {
      const changed = field === 'color' ? '#ffffff'
        : field === 'ior' ? 2
          : ['mapBlobId', 'normalMapBlobId', 'roughnessMapBlobId', 'metalnessMapBlobId', 'emissiveMapBlobId'].includes(field)
            ? (operation[field] === 'metal-2' ? 'other-2' : 'metal-2')
            : operation[field] === 0.5 ? 0.25 : 0.5
      expect(matchesStageEdit(operation, { ...operation, [field]: changed })).toBe(false)
      expect(matchesStageEdit({ ...operation, [field]: changed }, operation)).toBe(false)
    }
    expect(matchesStageEdit(operation, { ...operation, objectId: 'model:Table' })).toBe(false)
    expect(matchesStageEdit(operation, { ...operation, type: 'transformModel' } as never)).toBe(false)

    for (const minimal of [{ color: '#000000' }, { ior: 1 }, { ior: 2.333 },
      { metalness: 0 }, { roughness: 1 }, { opacity: 1 }, { transmission: 0 },
      { mapBlobId: '' }, { normalMapBlobId: null }, { emissiveMapBlobId: 'glow' }]) {
      const candidate = { ...base, operation: { type: 'updateMaterial', objectId: 'model:Chair', ...minimal } }
      expect(parseCameraAgentCommand(candidate)).toEqual(candidate)
    }
    for (const invalid of [
      {}, { color: undefined }, { color: '#abc' }, { color: 'aabbcc' }, { color: '#aabbcc ' },
      { color: 123 }, { metalness: -0.01 }, { metalness: 1.01 }, { roughness: Number.NaN },
      { opacity: Number.POSITIVE_INFINITY }, { transmission: 2 }, { ior: 0.99 }, { ior: 2.334 },
      { ior: Number.NaN }, { mapBlobId: ' spaced' }, { mapBlobId: 'a:b' }, { mapBlobId: 'a/b' },
      { mapBlobId: 'a\\b' }, { mapBlobId: 'toString' }, { mapBlobId: 'prototype' },
      { mapBlobId: 'bad\u0000id' }, { mapBlobId: 'a'.repeat(257) }, { normalMapBlobId: 1 },
      { unknown: true }, { objectId: 'camera:Chair' }, { objectId: 'path:Chair' }, { objectId: 'anchor:Chair' },
    ]) {
      expect(() => parseCameraAgentCommand({
        ...base, operation: { type: 'updateMaterial', objectId: 'model:Chair', ...invalid },
      })).toThrow()
    }
    expect(() => parseCameraAgentResult({ ...receipt, operation: { ...operation, color: '#000000' } }, command)).toThrow('COMMAND_FAILED')
    expect(() => parseCameraAgentResult({ ...receipt, operation: { ...operation, mapBlobId: 'other' } }, command)).toThrow('COMMAND_FAILED')
    expect(() => parseCameraAgentResult({ ...receipt, operation: { ...operation, objectId: 'model:Table' } }, command)).toThrow()
  })
})

it('binds transform scope, explicit baking consent and material slots to their receipts', () => {
  const sceneId = 'test'
  const objectId = 'model:Actor'
  const parse = (operation: object) => parseCameraAgentCommand({ type: 'editStage', sceneId, expectedRevision: 1, operation })
  const result = (operation: object) => ({ type: 'editStage', sceneId, revision: 2, operation })
  const pack = { type: 'packTransform', objectId, property: 'position', axis: 'y' }
  const unpack = { type: 'unpackTransform', objectId, clipId: 'clip', allowBake: false }
  const paint = { type: 'updateMaterial', objectId, slot: 1, roughness: 0.7 }
  const list = { type: 'listResources', sceneId, objectId, kind: 'materialSlots' }
  expect(parseCameraAgentCommand(list)).toEqual(list)
  expect(() => parseCameraAgentCommand({ ...list, objectId: undefined })).toThrow()
  expect(() => parse({ type: 'packTransform', objectId, axis: 'z' })).toThrow()
  expect(() => parse({ ...paint, slot: -1 })).toThrow()
  expect(() => parse({ ...paint, slot: 0.5 })).toThrow()
  const packed = result({ ...pack, clipId: 'clip' })
  expect(parseCameraAgentResult(packed, parse(pack))).toEqual(packed)
  expect(() => parseCameraAgentResult(packed, parse({ ...pack, axis: 'x' }))).toThrow('COMMAND_FAILED')
  expect(() => parseCameraAgentResult(result({ ...unpack, allowBake: true }), parse(unpack))).toThrow('COMMAND_FAILED')
  expect(() => parseCameraAgentResult(result({ ...paint, slot: 0 }), parse(paint))).toThrow('COMMAND_FAILED')
})

describe('authority-only stage operations', () => {
  const assetId = 'model-' + 'a'.repeat(64)
  const edit = (operation: object) => parseCameraAgentCommand({
    type: 'editStage', sceneId: 'studio', expectedRevision: 8, operation,
  })
  const clear = { type: 'clearScene', confirmSceneId: 'studio', confirm: 'clear-scene-and-history' }
  const remove = { type: 'deleteSceneAsset', assetId, confirmAssetId: assetId, confirm: 'delete-unused-asset' }
  it('requires explicit confirmation for the exact scene or unused asset', () => {
    for (const operation of [clear, remove]) {
      expect(edit(operation)).toMatchObject({ operation })
      expect(() => edit({ ...operation, confirm: undefined })).toThrow()
      expect(() => edit({ ...operation, force: true })).toThrow()
    }
    expect(() => edit({ ...clear, confirmSceneId: 'other' })).toThrow()
    expect(() => edit({ ...remove, confirmAssetId: 'pose-' + 'f'.repeat(64) })).toThrow()
  })
  it('checks the exact operation and revision before and after a commit', () => {
    const request = edit(remove)
    const result = { type: 'editStage', sceneId: 'studio', revision: 8, operation: remove }
    expect(parseCameraAgentResult(result, request, 'preflight')).toEqual(result)
    expect(() => parseCameraAgentResult(result, request)).toThrow()
    const committed = { ...result, revision: 9 }
    expect(parseCameraAgentResult(committed, request)).toEqual(committed)
    expect(() => parseCameraAgentResult(committed, request, 'preflight')).toThrow()
    expect(() => parseCameraAgentResult({ ...committed, operation: { ...remove, assetId: 'pose-' + 'f'.repeat(64) } }, request)).toThrow()
  })
})
