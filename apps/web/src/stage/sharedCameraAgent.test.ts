import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { readScene } from '@camera-sdk/collaboration/domainScene.js'
import { afterEach, expect, test, vi } from 'vitest'
import {
  configureSharedIK, configureSharedModeling, createSharedAuthority, createSharedClient, type SharedActor,
} from '@dreamerbird/workbench/collaboration'
import { FullbodySolver } from '@dreamerbird/threeik/fullbody'
import { runCameraAgentCommand } from './cameraAgent.js'
import type { CameraAgentCommand } from '@dreamloom/script-core'

afterEach(() => vi.unstubAllGlobals())

async function setup(canEdit = true, objects: Record<string, unknown> = {}) {
  const scene = 'stage'
  const authority = createSharedAuthority({
    scene, now: Date.now, ttl: 6000,
    state: {
      definitionVersion: '0.4.0', revisionHistory: ['baseline'],
      sheetsById: { Scene: { staticOverrides: { byObject: { Placements: { list: '[]' }, ...objects } },
        sequence: { type: 'PositionalSequence', length: 10, subUnitsPerUnit: 24, tracksByObject: {} } } },
    },
  })
  const user = { id: 'user', type: 'human', scene, session: 'user', canEdit } as const
  const client = createSharedClient({ transport: { async send(request) {
    if (['commit', 'acquire'].includes(request.kind)) throw new Error('Agent tried to write as the human')
    return authority.handle(user, request)
  } } })
  expect(await client.join()).toMatchObject({ ok: true })
  const fault = { dropCommitResponse: false, invalidateGrant: false }
  const actors = new Map<string, SharedActor>()
  const grants: SharedActor['delegation'][] = []
  const request = vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    if (url === '/stage/delegations') {
      const sessionId = crypto.randomUUID()
      const delegation = { ...body, from: 'user', expires: Date.now() + body.ttlMs }
      actors.set(sessionId, { id: 'bot', scene, type: 'agent', session: sessionId, delegation, canEdit })
      grants.push(delegation)
      const { incarnation, revision } = authority.record()
      return Response.json({ sessionId, incarnation: fault.invalidateGrant ? 'replaced' : incarnation, revision })
    }
    const actor = actors.get(new Headers(init.headers).get('X-Scene-Client')!)
    if (!actor || url !== '/stage/protocol' || body.protocol !== 4) return new Response(null, { status: 403 })
    if (body.request.kind === 'leave') actors.delete(actor.session)
    const result = authority.handle(actor, body.request)
    if (body.request.kind === 'commit' && fault.dropCommitResponse) {
      fault.dropCommitResponse = false
      throw new Error('response lost')
    }
    return Response.json(result)
  })
  vi.stubGlobal('fetch', request)
  const editor = { api: {}, sceneProps: {}, flushState: vi.fn() }
  const address = { sceneId: scene, dramaId: 'drama' }
  const execute = (command: CameraAgentCommand, turnId = 'turn') => runCameraAgentCommand(editor as never, {
    ...address, name: 'Stage', shared: { client, sceneUrl: '/stage' },
  }, { ...address, id: 1, turnId, command }, vi.fn(), new AbortController().signal, { timeSeconds: 0 })
  let historySerial = 0
  async function history(kind: 'undo' | 'redo') {
    const previous = grants.at(-1)
    if (!previous) throw new Error('Missing agent delegation')
    const response = await request('/stage/delegations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        operations: [...new Set([
          ...previous.operations, 'action_key', 'action_delete', 'action_move', 'action_fork',
        ])],
        resources: previous.resources, maxEdits: 64, ttlMs: 30_000,
      }),
    })
    const session = await response.json() as { sessionId: string }
    const actor = actors.get(session.sessionId)
    if (!actor) throw new Error('Missing agent session')
    const { revision, incarnation } = authority.record()
    const acquired = authority.handle(actor, {
      kind: 'acquire', base: revision, incarnation, intent: { kind },
    })
    if (!acquired.ok || !acquired.lease) return acquired
    return authority.handle(actor, {
      kind: 'commit', id: acquired.lease.id, fence: acquired.lease.fence,
      requestId: 'history-' + kind + '-' + ++historySerial,
    })
  }
  return { execute, client, grants, editor, actors, authority, request, fault, history }
}

test('preflights without writing and edits through a scoped Agent on the real P4 authority', async () => {
  const { execute, client, grants, editor, actors, authority } = await setup()
  const sceneId = 'stage'
  const script = 'box = primitive("box", name="Block")\nbox | position(1, 0, 0)'
  try {
    await expect(execute({ type: 'validatePipe', sceneId, script })).resolves.toMatchObject({ steps: 2, revision: 0 })
    expect(grants).toHaveLength(0)
    await expect(execute({ type: 'editStage', sceneId, expectedRevision: 0, operation: { type: 'executePipe', script } }))
      .resolves.toMatchObject({ revision: 1, operation: { objects: { box: 'model:Block' } } })
    const transform = { type: 'transformModel', objectId: 'model:Block', transform: { position: { x: 2, y: 0, z: 0 } } } as const
    await expect(execute({ type: 'editStage', sceneId, expectedRevision: 0, operation: transform }))
      .rejects.toMatchObject({ code: 'REVISION_CONFLICT' })
    await expect(execute({ type: 'editStage', sceneId, expectedRevision: 1, operation: transform }))
      .resolves.toMatchObject({ revision: 2 })
    expect(grants[1]).toMatchObject({ operations: ['position'], maxEdits: 1 })
    expect(grants[1]!.resources).not.toContain('*')
    await expect(execute({ type: 'editStage', sceneId, expectedRevision: 2,
      operation: { type: 'renameObject', objectId: 'model:Block', name: 'Panel' } })).resolves.toMatchObject({ revision: 3 })
    const camera = await execute({ type: 'createCamera', sceneId })
    if (camera.type !== 'createCamera') throw new Error('Missing camera ID')
    await expect(execute({ type: 'updateCamera', sceneId, expectedRevision: 4, objectId: camera.objectId, position: { x: 1, y: 2, z: 3 } }))
      .resolves.toMatchObject({ revision: 5 })
    const path = await execute({ type: 'editStage', sceneId, expectedRevision: 5,
      operation: { type: 'createCustomPath', points: [{ x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 2 }], closed: false } })
    if (path.type !== 'editStage' || path.operation.type !== 'createCustomPath') throw new Error('Missing path ID')
    await expect(execute({ type: 'editStage', sceneId, expectedRevision: 6, operation: {
      type: 'bindCameraPath', objectId: camera.objectId, pathId: path.operation.pathId, progressMode: 'independent',
    } })).resolves.toMatchObject({ revision: 7 })
    await expect(execute({ type: 'editStage', sceneId, expectedRevision: 7, operation: {
      type: 'setCameraPathKeyframe', objectId: camera.objectId, timeSeconds: 1, progress: 0.5,
    } })).resolves.toMatchObject({ revision: 8 })
    expect(authority.record().audit.every(r => r.actor.type === 'agent' && r.from === 'user')).toBe(true)
    expect(client.view().snapshot?.revision).toBe(8)
    expect(actors.size).toBe(0)
    expect(editor.flushState).not.toHaveBeenCalled()
  } finally { await client.close() }
})

test('viewer and missing turn cannot request a delegation', async () => {
  const { execute, client, request } = await setup(false)
  try {
    for (const turn of ['', 'turn']) {
      await expect(execute({ type: 'createCamera', sceneId: 'stage' }, turn)).rejects.toMatchObject({ code: 'EDITOR_UNAVAILABLE' })
    }
    expect(request).not.toHaveBeenCalled()
  } finally { await client.close() }
})

test('submits a Pipe solid and a wall using a real host WASM kernel', async () => {
  configureSharedModeling(new WebAssembly.Instance(new WebAssembly.Module(
    readFileSync(createRequire(import.meta.url).resolve('@dreamerbird/workbench/collaboration/kernel.wasm')),
  )))
  const { execute, client, authority } = await setup()
  try {
    await execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 0, operation: {
      type: 'executePipe', script: 'part = solid("result = box(1,2,3)")\nwall1 = wall(4, 2, 0.2)\npost = solid("result = cyl(0.5, 1)")',
    } })
    const items = [...readScene(authority.record().state).items.values()]
    expect(items.map(i => i.key)).toEqual(['part', 'wall1', 'post'])
    expect(items[0]!.solid?.size).toEqual({ width: 1, height: 2, depth: 3 })
    expect(items[1]!.solid?.size).toEqual({ width: 4, height: 2, depth: 0.2 })
    expect(items[2]!.solid?.shape.effects?.[0]).toMatchObject({ kind: 'recipe', code: 'result = cyl(0.5, 1)\n' })
    expect(authority.record().revision).toBe(1)
  } finally { await client.close() }
})

test('inserts, moves and copies animation keys against the observed action', async () => {
  const position = { x: 0, y: 0, z: 0 }
  const { execute, client, authority } = await setup(true, {
    Placements: { list: JSON.stringify([{ key: 'Film', uid: 'film', position, primitive: 'box' }]) },
    Film: { animationTracks: JSON.stringify({
      version: 2,
      tracks: [{ id: 'main', kind: 'object', strips: [{
        id: 'slide', assetId: 'local:object-transform', baked: true, actionId: 'travel', startMs: 0, sourceInMs: 0,
        sourceOutMs: 1000, objectChannels: ['position'], sourceDurationMs: 1000,
      }] }],
      actions: [{ id: 'travel', channels: [{ kind: 'position', keys: [
        { id: 'origin', timeMs: 0, value: position }, { id: 'end', timeMs: 1000, value: { ...position, x: 1 } },
      ] }] }],
    }) },
  })
  try {
    const target = { objectId: 'model:Film', clipId: 'slide' } as const
    const channel = { kind: 'position' } as const
    await execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 0, operation: {
      ...target, type: 'setActionKeyframe', timeMs: 300, assignment: { channel, value: { ...position, x: 2 } },
    } })
    await execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 1, operation: {
      ...target, type: 'moveActionKeyframe', timeMs: 300, toTimeMs: 400, channel,
    } })
    await execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 2, operation: {
      ...target, type: 'setActionCurve', timeMs: 400, channel, component: 'position.x', curve: { interpolation: 'hold' },
    } })
    await execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 3, operation: {
      ...target, type: 'editActionKeys', keys: [{ timeMs: 400, channel }], edit: { kind: 'copy', toTimeMs: 700 },
    } })
    const raw = readScene(authority.record().state).items.get('film')!.props.animationTracks
    const keys = JSON.parse(String(raw)).actions[0].channels[0].keys
    expect(keys[1].componentCurves).toEqual({ 'position.x': { interpolation: 'hold' } })
    expect(keys[2].componentCurves).toEqual(keys[1].componentCurves)
    expect(keys).toMatchObject([
      { timeMs: 0 }, { timeMs: 400, value: { x: 2 } }, { timeMs: 700, value: { x: 2 } }, { timeMs: 1000 },
    ])
  } finally { await client.close() }
})

test('recovers a lost Agent receipt without duplicating a write and closes a stale grant', async () => {
  const { execute, client, actors, authority, fault } = await setup()
  try {
    fault.dropCommitResponse = true
    await expect(execute({ type: 'createCamera', sceneId: 'stage' })).resolves.toMatchObject({ revision: 1 })
    expect(authority.record().audit).toHaveLength(1)
    fault.invalidateGrant = true
    await expect(execute({ type: 'createCamera', sceneId: 'stage' })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' })
    expect(authority.record().audit).toHaveLength(1)
    expect(actors.size).toBe(0)
  } finally { await client.close() }
})

test('playback Pipe validation is side-effect free and playback stays local', async () => {
  const { client, execute, editor, grants } = await setup()
  try {
    const sequence = { getState: async () => ({ length: 10 }), pause: vi.fn(), seek: vi.fn() }
    Object.assign(editor.api, { sequence })
    const script = 'pause()\nseek(2)'
    const sceneId = 'stage'
    await expect(execute({ type: 'validatePipe', sceneId, script })).resolves.toMatchObject({ steps: 2, revision: 0 })
    expect(sequence.pause).not.toHaveBeenCalled()
    await expect(execute({ type: 'editStage', sceneId, expectedRevision: 0, operation: { type: 'executePipe', script } }))
      .resolves.toMatchObject({ revision: 0 })
    expect(sequence.pause).toHaveBeenCalledOnce()
    expect(sequence.seek).toHaveBeenCalledWith({ position: 2 })
    expect(grants).toHaveLength(0)
  } finally { await client.close() }
})

test('Scene Pipe action commands edit keys, curves and selections in one collaborative revision', async () => {
  const position = { x: 0, y: 0, z: 0 }
  const { execute, client, authority } = await setup(true, {
    Placements: { list: JSON.stringify([{ key: 'Film', uid: 'film', position, primitive: 'box' }]) },
    Film: { animationTracks: JSON.stringify({
      version: 2,
      tracks: [{ id: 'main', kind: 'object', strips: [{
        id: 'slide', assetId: 'local:object-transform', baked: true, actionId: 'travel', startMs: 0, sourceInMs: 0,
        sourceOutMs: 1000, objectChannels: ['position'], sourceDurationMs: 1000,
      }] }],
      actions: [{ id: 'travel', channels: [{ kind: 'position', keys: [
        { id: 'origin', timeMs: 0, value: position }, { id: 'end', timeMs: 1000, value: { ...position, x: 1 } },
      ] }] }],
    }) },
  })
  try {
    const script = `film = object("model:Film")
film | action_key("position", 0.25, [2, 3, 4], strip="slide")
 | action_component("position", 0.25, "position.x", 7, strip="slide")
 | action_duplicate("position", 0.25, 0.5, strip="slide")
 | action_component_curve("position", 0.5, "position.y", "hold", strip="slide")
 | action_curve("position", 0.25, "bezier", handles=[0.2, 0, 0.8, 1], strip="slide")
 | action_component("position", 0.5, "position.y", 9, to=0.6, strip="slide")
 | action_copy_keys([["position", 0.6]], 0.75, strip="slide")
 | action_move_keys([["position", 0.75]], -0.05, strip="slide")
 | action_scale_keys([["position", 0.7]], 2, 0.5, strip="slide")
 | action_delete_keys([["position", 0.9]], strip="slide")`
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script }))
      .resolves.toMatchObject({ steps: 11, revision: 0 })
    await expect(execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 0, operation: { type: 'executePipe', script } }))
      .resolves.toMatchObject({ revision: 1 })
    const raw = readScene(authority.record().state).items.get('film')!.props.animationTracks
    const keys = JSON.parse(String(raw)).actions[0].channels[0].keys
    expect(keys.map((key: { timeMs: number }) => key.timeMs)).toEqual([0, 250, 600, 1000])
    expect(keys[1]).toMatchObject({
      timeMs: 250, value: { x: 7, y: 3, z: 4 },
      interpolation: 'bezier', handles: [0.2, 0, 0.8, 1],
    })
    expect(keys[1].componentCurves).toBeUndefined()
    expect(keys[2]).toMatchObject({
      timeMs: 600, value: { x: 7, y: 9, z: 4 },
      componentCurves: { 'position.y': { interpolation: 'hold' } },
    })
    for (const invalid of [
      'film | action_component("position", 0.25, "scale.x", 1, strip="slide")',
      'film | action_component_curve("position", 0.25, "position.x", "reset", handles=[0, 1, 1, 0], strip="slide")',
      'film | action_scale_keys([["position", 0.25]], 0, 0, strip="slide")',
      'film | action_move_keys([["position", 0.25], ["position", 0.25]], 1, strip="slide")',
      'film | action_delete_keys([], strip="slide")',
    ]) {
      const badScript = `film = object("model:Film")\n${invalid}`
      await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: badScript }))
        .rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
      await expect(execute({
        type: 'editStage', sceneId: 'stage', expectedRevision: 1,
        operation: { type: 'executePipe', script: badScript },
      })).rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
      expect(authority.record().revision).toBe(1)
    }
  } finally { await client.close() }
})

function humanoidRig() {
  const names = [
    'Hips', 'Spine', 'Head', 'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
    'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightShoulder', 'RightArm', 'RightForeArm',
    'RightHand', 'RightUpLeg', 'RightLeg', 'RightFoot',
  ]
  const bone = (name: string) => 'mixamorig' + name
  const parent: Record<string, string | null> = {
    Hips: null, Spine: 'Hips', Head: 'Spine',
    LeftShoulder: 'Spine', LeftArm: 'LeftShoulder', LeftForeArm: 'LeftArm', LeftHand: 'LeftForeArm',
    RightShoulder: 'Spine', RightArm: 'RightShoulder', RightForeArm: 'RightArm', RightHand: 'RightForeArm',
    LeftUpLeg: 'Hips', LeftLeg: 'LeftUpLeg', LeftFoot: 'LeftLeg',
    RightUpLeg: 'Hips', RightLeg: 'RightUpLeg', RightFoot: 'RightLeg',
  }
  const parents = Object.fromEntries(names.map(name => [bone(name), parent[name] ? bone(parent[name]!) : null]))
  const points = {
    armL: { root: bone('LeftArm'), bone: bone('LeftHand') },
    armR: { root: bone('RightArm'), bone: bone('RightHand') },
    legL: { root: bone('LeftUpLeg'), bone: bone('LeftFoot') },
    legR: { root: bone('RightUpLeg'), bone: bone('RightFoot') },
  }
  const rest = Object.fromEntries(names.map(name => [bone(name), {
    parent: parent[name] ? bone(parent[name]!) : null,
    position: name === 'LeftUpLeg' ? [-0.1, 0, 0] : name === 'RightUpLeg' ? [0.1, 0, 0] : [0, 0, 0],
    rotation: [0, 0, 0, 1],
    parentRotation: [0, 0, 0, 1],
  }]))
  const bones = Object.fromEntries(names.map(name => [bone(name), {
    position: name === 'Hips' ? [0, 0, 0] : [0.2, 0, 0],
    rotation: name === 'LeftArm'
      ? [0, 0, 0.3826834, 0.9238795]
      : name === 'RightArm' ? [0, 0, -0.258819, 0.9659258] : [0, 0, 0, 1],
  }]))
  return { rig: { parents, points, scale: 1, rest }, pose: JSON.stringify({ kind: 'custom', bones }) }
}

test('Scene Pipe IK rotation, fullbody targets and mirror work against the authoritative rig', async () => {
  configureSharedIK(FullbodySolver)
  const { rig, pose } = humanoidRig()
  const { execute, client, authority, editor, grants } = await setup(true, {
    Placements: { list: JSON.stringify([{
      key: 'Actor', uid: 'actor', position: { x: 0, y: 0, z: 0 }, libraryEntryId: 'figure', rig,
    }]) },
    Actor: { pose },
  })
  try {
    const script = `actor = object("model:Actor")
actor | ik("armL", [1, 1, 0], mode="local", rotation=[0, 0, 0.7071068, 0.7071068])
 | ik("armR", [1, 1, 0], mode="fullbody", targets=[["legL", [1, 0, 0]]])`
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script }))
      .resolves.toMatchObject({ steps: 3, revision: 0 })
    expect(grants).toHaveLength(0)
    await expect(execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 0, operation: { type: 'executePipe', script } }))
      .resolves.toMatchObject({ revision: 1 })
    const solved = (JSON.parse(String(readScene(authority.record().state).objects.Actor!.pose)) as {
      bones: Record<string, { rotation: number[] }>
    }).bones
    expect(solved['mixamorigLeftArm']!.rotation).not.toEqual([0, 0, 0.3826834, 0.9238795])
    expect(solved['mixamorigRightArm']!.rotation).not.toEqual([0, 0, -0.258819, 0.9659258])

    const mirror = 'actor = object("model:Actor")\nactor | mirror_pose("swap")'
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: mirror }))
      .resolves.toMatchObject({ steps: 2, revision: 1 })
    await expect(execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 1, operation: { type: 'executePipe', script: mirror } }))
      .resolves.toMatchObject({ revision: 2 })
    const mirrored = (JSON.parse(String(readScene(authority.record().state).objects.Actor!.pose)) as {
      bones: Record<string, { rotation: number[] }>
    }).bones
    expect(mirrored['mixamorigRightArm']!.rotation).not.toEqual(solved['mixamorigRightArm']!.rotation)
    expect(authority.record().audit.every(entry => entry.actor.type === 'agent')).toBe(true)

    for (const bad of [
      'actor = object("model:Actor")\nactor | ik("armL", [1, 1, 0], limits=true)',
      'actor = object("model:Actor")\nactor | ik("armL", [1, 1, 0], mode="local", targets=[["legL", [1, 0, 0]]])',
      'actor = object("model:Actor")\nactor | ik("armL", [1, 1, 0], rotation=[0, 0, 0, 0])',
      'actor = object("model:Actor")\nactor | mirror_pose("sideways")',
    ]) {
      await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: bad }))
        .rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
      await expect(execute({
        type: 'editStage', sceneId: 'stage', expectedRevision: 2,
        operation: { type: 'executePipe', script: bad },
      })).rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
    }
    expect(authority.record().revision).toBe(2)
    expect(editor.flushState).not.toHaveBeenCalled()
  } finally { await client.close() }
})

test('Scene Pipe motion tools inspect and edit curves, require an explicit gate, and reject unsupported tools', async () => {
  const { execute, client, authority, editor, grants } = await setup(true, {
    Placements: { list: JSON.stringify([{
      key: 'Film', uid: 'film', position: { x: 0, y: 0, z: 0 }, primitive: 'box',
    }]) },
  })
  const pathDisplay = vi.fn(async () => ({ data: { visible: true, keys: 2 } }))
  const seek = vi.fn()
  Object.assign(editor.api, {
    sequence: { getState: async () => ({ length: 10, position: 0 }), pause: vi.fn(), seek },
    motion: { pathDisplay },
  })
  try {
    const keys = 'film = object("model:Film")\nfilm | keyframe("position.x", 0, 1)\n | keyframe("position.x", 1, 3)'
    await expect(execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 0, operation: { type: 'executePipe', script: keys } }))
      .resolves.toMatchObject({ revision: 1 })
    const script = `film = object("model:Film")
film | motion_path()
 | move_path_key(position=0, x=5)
 | auto_key(action="enable")
 | auto_key(action="disable")
 | pose_status()
 | display_path(action="show")`
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script }))
      .resolves.toMatchObject({ steps: 7, revision: 1 })
    expect(pathDisplay).not.toHaveBeenCalled()
    const result = await execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 1,
      operation: { type: 'executePipe', script },
    })
    expect(result).toMatchObject({
      revision: 2,
      operation: { motion: [
        { tool: 'trajectory' },
        { tool: 'movePoint' },
        { tool: 'autoKey' },
        { tool: 'autoKey' },
        { tool: 'status' },
        { tool: 'pathDisplay', data: { visible: true, keys: 2 } },
      ] },
    })
    expect(pathDisplay).toHaveBeenCalledWith({ objectId: 'model:Film', action: 'show' })
    const moved = await execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 2,
      operation: { type: 'executePipe', script: 'film = object("model:Film")\nfilm | motion_path()' },
    })
    expect(moved).toMatchObject({ revision: 2 })
    const movedMotion = (moved as unknown as { operation: { motion: Array<{ data: { keys: Array<{ value: { x: number } }> } }> } }).operation.motion
    expect(movedMotion[0]!.data.keys[0]!.value.x).toBe(5)
    const grantsBefore = grants.length
    for (const [script, code] of [
      ['film = object("model:Film")\nfilm | bake_motion(fps=30)', 'COMMAND_FAILED'],
      ['film = object("model:Film")\nfilm | match_motion(fromStripId="a", toStripId="b")', 'COMMAND_FAILED'],
    ] as const) {
      await expect(execute({ type: 'validatePipe', sceneId: 'stage', script }))
        .rejects.toMatchObject({ code, pipe: { code: 'INVALID_ARGUMENT' } })
    }
    expect(grants).toHaveLength(grantsBefore)
    expect(authority.record().revision).toBe(2)
  } finally { await client.close() }
})

test('Scene Pipe bake_motion converts host sampling into one authoritative transaction', async () => {
  const { execute, client, authority, editor, grants } = await setup(true, {
    Placements: { list: JSON.stringify([{
      key: 'Film', uid: 'film', position: { x: 0, y: 0, z: 0 }, primitive: 'box',
    }]) },
  })
  const calls: string[] = []
  const frames = 11
  const keys = (value: (index: number) => unknown) =>
    Array.from({ length: frames }, (_, index) => ({
      id: String(index),
      timeMs: index === frames - 1 ? 10_000 : index * 1000,
      value: value(index),
    }))
  const payload = JSON.stringify({
    fps: 1,
    layers: [{
      id: 'baked-clip', trackId: 'baked-track', actionId: 'baked-action',
      channels: [
        { kind: 'position', keys: keys(() => ({ x: 0, y: 0, z: 0 })) },
        { kind: 'quaternion', keys: keys(() => ({ x: 0, y: 0, z: 0, w: 1 })) },
        { kind: 'scale', keys: keys(() => ({ x: 1, y: 1, z: 1 })) },
      ],
    }],
  })
  ;(editor as unknown as { motionHost: unknown }).motionHost = {
    async bake(uid: string, options: { fps?: number }) {
      calls.push('bake:' + uid + ':' + String(options.fps))
      return {
        payload,
        data: { fps: 1, durationMs: 10_000, frames: 11, keyCount: 33, boneCount: 0, stripIds: ['baked-clip'] },
      }
    },
  }
  try {
    const bake = 'film = object("model:Film")\nfilm | bake_motion(fps=1)'
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: bake }))
      .resolves.toMatchObject({ steps: 2, revision: 0 })
    expect(grants).toHaveLength(0)
    const baked = await execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 0, operation: { type: 'executePipe', script: bake } })
    expect(baked).toMatchObject({
      revision: 1,
      operation: { motion: [{ tool: 'bake', data: { frames: 11, stripIds: ['baked-clip'] } }] },
    })
    const bakedDoc = JSON.parse(String(readScene(authority.record().state).objects.Film!.animationTracks))
    expect(bakedDoc.tracks).toMatchObject([{ id: 'baked-track', kind: 'object', strips: [{ id: 'baked-clip', baked: true }] }])
    expect(calls).toEqual(['bake:film:1', 'bake:film:1'])
    expect(authority.record().revision).toBe(1)
  } finally { await client.close() }
})

test('Scene Pipe refine_action converts channel refinement into authoritative key edits with undo and redo', async () => {
  const position = { x: 0, y: 0, z: 0 }
  const { execute, client, authority, grants, history } = await setup(true, {
    Placements: { list: JSON.stringify([{
      key: 'Film', uid: 'film', position, primitive: 'box',
    }]) },
    Film: { animationTracks: JSON.stringify({
      version: 2,
      tracks: [{ id: 'main', kind: 'object', strips: [{
        id: 'slide', assetId: 'local:object-transform', baked: true, actionId: 'travel',
        startMs: 0, sourceInMs: 0, sourceOutMs: 1000, objectChannels: ['position'],
        sourceDurationMs: 1000,
      }] }],
      actions: [{ id: 'travel', channels: [{ kind: 'position', keys: [0, 1, 2, 3, 4].map((x, index) => ({
        id: 'key-' + index, timeMs: index * 250, value: { x, y: 0, z: 0 },
      })) }] }],
    }) },
  })
  try {
    const script = 'film = object("model:Film")\nfilm | refine_action(stripId="slide", operation="simplify", tolerance=0.01)'
    const beforeGrants = grants.length
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script }))
      .resolves.toMatchObject({ steps: 2, revision: 0 })
    expect(grants).toHaveLength(beforeGrants)
    expect(authority.record().revision).toBe(0)
    await expect(execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 0,
      operation: { type: 'executePipe', script },
    })).resolves.toMatchObject({
      revision: 1,
      operation: { motion: [{
        tool: 'refine',
        data: { stripId: 'slide', operation: 'simplify', before: 5, after: 2, changedChannels: 1 },
      }] },
    })
    const keysOf = () => {
      const doc = JSON.parse(String(readScene(authority.record().state).objects.Film!.animationTracks)) as {
        actions: Array<{ id: string; channels: Array<{ keys: Array<{ id: string }> }> }>
      }
      return doc.actions[0]!.channels[0]!.keys.map((key) => key.id)
    }
    expect(keysOf()).toEqual(['key-0', 'key-4'])
    await expect(history('undo')).resolves.toMatchObject({ ok: true })
    expect(keysOf()).toEqual(['key-0', 'key-1', 'key-2', 'key-3', 'key-4'])
    await expect(history('redo')).resolves.toMatchObject({ ok: true })
    expect(keysOf()).toEqual(['key-0', 'key-4'])
  } finally { await client.close() }
})

test('Scene Pipe refine_action forks a shared action so other strips retain their keys', async () => {
  const position = { x: 0, y: 0, z: 0 }
  const keys = [0, 1, 2, 3, 4].map((x, index) => ({
    id: 'key-' + index, timeMs: index * 250, value: { x, y: 0, z: 0 },
  }))
  const { execute, client, authority, history } = await setup(true, {
    Placements: { list: JSON.stringify([{
      key: 'Film', uid: 'film', position, primitive: 'box',
    }]) },
    Film: { animationTracks: JSON.stringify({
      version: 2,
      tracks: [
        { id: 'main', kind: 'object', strips: [{
          id: 'slide-a', assetId: 'local:object-transform', baked: true, actionId: 'travel',
          startMs: 0, sourceInMs: 0, sourceOutMs: 1000, objectChannels: ['position'],
          sourceDurationMs: 1000,
        }] },
        { id: 'copy', kind: 'object', strips: [{
          id: 'slide-b', assetId: 'local:object-transform', baked: true, actionId: 'travel',
          startMs: 2000, sourceInMs: 0, sourceOutMs: 1000, objectChannels: ['position'],
          sourceDurationMs: 1000,
        }] },
      ],
      actions: [{ id: 'travel', channels: [{ kind: 'position', keys }] }],
    }) },
  })
  try {
    const script = 'film = object("model:Film")\nfilm | refine_action(stripId="slide-a", operation="simplify", tolerance=0.01)'
    await expect(execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 0,
      operation: { type: 'executePipe', script },
    })).resolves.toMatchObject({
      revision: 1,
      operation: { motion: [{ tool: 'refine', data: { before: 5, after: 2 } }] },
    })
    const docOf = () => JSON.parse(String(readScene(authority.record().state).objects.Film!.animationTracks)) as {
      tracks: Array<{ strips: Array<{ id: string; actionId: string }> }>
      actions: Array<{ id: string; channels: Array<{ keys: Array<{ id: string }> }> }>
    }
    const refined = docOf()
    expect(refined.tracks[0]!.strips[0]!.actionId).not.toBe('travel')
    expect(refined.tracks[1]!.strips[0]!.actionId).toBe('travel')
    expect(refined.actions.find(action => action.id === 'travel')!.channels[0]!.keys).toHaveLength(5)
    expect(refined.actions.find(action => action.id === refined.tracks[0]!.strips[0]!.actionId)!.channels[0]!.keys)
      .toHaveLength(2)
    await expect(history('undo')).resolves.toMatchObject({ ok: true })
    const undone = docOf()
    expect(undone.actions).toHaveLength(1)
    expect(undone.tracks[0]!.strips[0]!.actionId).toBe('travel')
    expect(undone.actions[0]!.channels[0]!.keys).toHaveLength(5)
    await expect(history('redo')).resolves.toMatchObject({ ok: true })
    expect(docOf()).toEqual(refined)
  } finally { await client.close() }
})

test('Scene Pipe match_motion submits a planned transition alignment through the authority', async () => {
  const { execute, client, authority, editor, grants } = await setup(true, {
    Placements: { list: JSON.stringify([{
      key: 'Film', uid: 'film', position: { x: 0, y: 0, z: 0 }, primitive: 'box',
    }]) },
    Film: { animationTracks: JSON.stringify({
      version: 2,
      tracks: [
        { id: 'legs', kind: 'bone', strips: [{
          id: 'a', assetId: 'walk', startMs: 0, sourceInMs: 0, sourceOutMs: 1000, sourceDurationMs: 1000,
        }] },
        { id: 'arms', kind: 'bone', strips: [{
          id: 'b', assetId: 'walk', startMs: 1000, sourceInMs: 0, sourceOutMs: 1000, sourceDurationMs: 1000,
        }] },
      ],
    }) },
  })
  const calls: string[] = []
  ;(editor as unknown as { motionHost: unknown }).motionHost = {
    async align(uid: string, options: { fromStripId: string; toStripId: string; blendMs?: number }) {
      calls.push('align:' + uid + ':' + options.fromStripId + ':' + options.toStripId)
      return {
        args: [options.fromStripId, options.toStripId, options.blendMs ?? 200, 0, [0, 0, 0, 0]],
        data: {
          fromStripId: options.fromStripId, toStripId: options.toStripId,
          startMs: 800, endMs: 1000, blendMs: 200, phaseMs: 0, incomingEndMs: 1800,
          rootBone: 'Hips', offset: { x: 0, y: 0, z: 0, yaw: 0 }, matchedFeet: [],
        },
      }
    },
  }
  try {
    const align = 'film = object("model:Film")\nfilm | match_motion(fromStripId="a", toStripId="b", blendMs=200)'
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: align }))
      .resolves.toMatchObject({ steps: 2, revision: 0 })
    expect(grants).toHaveLength(0)
    await expect(execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 0, operation: { type: 'executePipe', script: align } }))
      .resolves.toMatchObject({
        revision: 1,
        operation: { motion: [{ tool: 'align', data: { blendMs: 200, matchedFeet: [] } }] },
      })
    expect(calls).toEqual(['align:film:a:b', 'align:film:a:b'])
    const doc = JSON.parse(String(readScene(authority.record().state).objects.Film!.animationTracks))
    expect(doc.tracks[0].strips[0]).toMatchObject({ id: 'a', startMs: 0 })
    expect(doc.tracks[1].strips[0]).toMatchObject({ id: 'b', startMs: 800, rootAlignment: { x: 0, y: 0, z: 0, yaw: 0 } })
    expect(authority.record().revision).toBe(1)
  } finally { await client.close() }
})

test('Scene Pipe display_path rejects during validation when the host cannot show motion paths', async () => {
  const { execute, client, authority, editor } = await setup(true, {
    Placements: { list: JSON.stringify([{
      key: 'Film', uid: 'film', position: { x: 0, y: 0, z: 0 }, primitive: 'box',
    }]) },
  })
  Object.assign(editor.api, { sequence: { getState: async () => ({ length: 10, position: 0 }) } })
  try {
    await expect(execute({
      type: 'validatePipe', sceneId: 'stage',
      script: 'film = object("model:Film")\nfilm | display_path(action="show")',
    })).rejects.toMatchObject({ code: 'COMMAND_FAILED', pipe: { code: 'INVALID_ARGUMENT' } })
    expect(authority.record().revision).toBe(0)
  } finally { await client.close() }
})

test('Scene Pipe contacts and pending pose tools persist through the authority and report state', async () => {
  configureSharedIK(FullbodySolver)
  const { rig, pose } = humanoidRig()
  const { execute, client, authority, editor } = await setup(true, {
    Placements: { list: JSON.stringify([{
      key: 'Actor', uid: 'actor', position: { x: 0, y: 0, z: 0 }, libraryEntryId: 'figure', rig,
    }]) },
    Actor: {
      pose,
      poseAdjustments: JSON.stringify({ 0: pose }),
    },
  })
  const seek = vi.fn()
  Object.assign(editor.api, {
    sequence: { getState: async () => ({ length: 10, position: 0 }), pause: vi.fn(), seek },
  })
  try {
    const pending = `actor = object("model:Actor")
actor | auto_key(action="jump", position=0)
 | pose_status()
 | pending_poses(action="discard")`
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: pending }))
      .resolves.toMatchObject({ steps: 4, revision: 0 })
    const discarded = await execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 0,
      operation: { type: 'executePipe', script: pending },
    })
    expect(discarded).toMatchObject({
      revision: 1,
      operation: { motion: [
        { tool: 'autoKey', data: { positions: [0] } },
        { tool: 'status', data: { positions: [0] } },
        { tool: 'pending', data: { positions: [] } },
      ] },
    })
    expect(seek).toHaveBeenCalledWith({ position: 0 })
    expect(readScene(authority.record().state).objects.Actor!.poseAdjustments).toBeUndefined()

    const add = `actor = object("model:Actor")
actor | ik_contact(action="add", limb="leftHand", startMs=0, endMs=500, point=[1, 2, 3])`
    await expect(execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 1, operation: { type: 'executePipe', script: add } }))
      .resolves.toMatchObject({ revision: 2, operation: { motion: [{ tool: 'contact' }] } })
    const row = (JSON.parse(String(readScene(authority.record().state).objects.Actor!.animationContacts)) as Array<{
      contactId: string
    }>)[0]!
    expect(row).toMatchObject({ limb: 'leftHand', startMs: 0, endMs: 500, weight: 1 })
    const listed = await execute({
      type: 'validatePipe', sceneId: 'stage',
      script: 'actor = object("model:Actor")\nactor | list_contacts()',
    })
    expect(listed).toMatchObject({ type: 'validatePipe' })
    const contacts = await execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 2,
      operation: { type: 'executePipe', script: 'actor = object("model:Actor")\nactor | list_contacts()' },
    })
    expect(contacts).toMatchObject({
      revision: 2,
      operation: { motion: [{ tool: 'contacts', data: { contacts: [{ contactId: row.contactId }] } }] },
    })
    const remove = `actor = object("model:Actor")
actor | ik_contact(action="remove", contactId=${JSON.stringify(row.contactId)})`
    await expect(execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 2, operation: { type: 'executePipe', script: remove } }))
      .resolves.toMatchObject({ revision: 3, operation: { motion: [{ tool: 'contact', data: { contacts: [] } }] } })
    expect(readScene(authority.record().state).objects.Actor!.animationContacts).toBe('')
    for (const bad of [
      'actor = object("model:Actor")\nactor | ik_contact(action="add", limb="leftHand", startMs=0, endMs=500)',
      'actor = object("model:Actor")\nactor | ik_contact(action="add", limb="leftHand", startMs=0, endMs=500, point=[1,2,3], fadeMs=400)',
    ]) {
      await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: bad }))
        .rejects.toMatchObject({ code: expect.stringMatching(/COMMAND_FAILED|INVALID_STAGE_EDIT/) })
    }
    expect(authority.record().revision).toBe(3)
  } finally { await client.close() }
})

test('Scene Pipe ik_contact samples a missing point through the motion host and resolves target keys', async () => {
  const { rig, pose } = humanoidRig()
  const { execute, client, authority, editor } = await setup(true, {
    Placements: { list: JSON.stringify([
      { key: 'Actor', uid: 'actor', position: { x: 0, y: 0, z: 0 }, libraryEntryId: 'figure', rig },
      { key: 'Table', uid: 'table', position: { x: 1, y: 0, z: 0 }, libraryEntryId: 'figure', rig },
    ]) },
    Actor: { pose },
  })
  const calls: Array<[string, Record<string, unknown>]> = []
  ;(editor as unknown as { motionHost: unknown }).motionHost = {
    async contact(uid: string, options: Record<string, unknown>) {
      calls.push([uid, options])
      return {
        contacts: [{
          contactId: options.contactId,
          limb: options.limb,
          startMs: options.startMs,
          endMs: options.endMs,
          targetId: options.targetId,
          point: { x: 1, y: 2, z: 3 },
          weight: options.weight,
          fadeMs: options.fadeMs,
        }],
      }
    },
  }
  try {
    const script = `actor = object("model:Actor")
table = object("model:Table")
actor | ik_contact(action="add", limb="leftHand", startMs=0, endMs=500, targetId=table)`
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script }))
      .resolves.toMatchObject({ steps: 3, revision: 0 })
    await expect(execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 0,
      operation: { type: 'executePipe', script },
    })).resolves.toMatchObject({ revision: 1 })
    expect(calls).toHaveLength(2)
    expect(calls[0]).toEqual([
      'actor',
      expect.objectContaining({
        action: 'add', limb: 'leftHand', startMs: 0, endMs: 500, targetId: 'model:Table', weight: 1, fadeMs: 0,
      }),
    ])
    const row = (JSON.parse(String(readScene(authority.record().state).objects.Actor!.animationContacts)) as Array<{
      contactId: string
      targetId: string
      point: { x: number; y: number; z: number }
    }>)[0]!
    expect(row).toMatchObject({ targetId: 'model:Table', point: { x: 1, y: 2, z: 3 } })
  } finally { await client.close() }
})

test('Scene Pipe follow keeps the created path key and the referenced model binding aligned', async () => {
  const { execute, client, authority } = await setup(true, {
    Placements: { list: JSON.stringify([{
      key: 'Actor', uid: 'actor', position: { x: 0, y: 0, z: 0 }, libraryEntryId: 'figure',
    }]) },
  })
  try {
    const script = `route = path([[0, 0, 0], [3, 0, 2]])
actor = object("model:Actor")
actor | follow(route, duration=1)`
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script }))
      .resolves.toMatchObject({ steps: 3, revision: 0 })
    await expect(execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 0,
      operation: { type: 'executePipe', script },
    })).resolves.toMatchObject({ revision: 1 })
    const state = readScene(authority.record().state)
    expect(state.paths.has('route')).toBe(true)
    const clip = JSON.parse(String(state.objects.Actor!.characterPathClips)).clips[0] as {
      pathId: string
      pathKey: string
    }
    expect(clip.pathKey).toBe('route')
    const path = JSON.parse(String(state.objects.Paths!.list))[0] as {
      pathKey: string
      characterPathId: string
    }
    expect(path.pathKey).toBe('route')
    expect(clip.pathId).toBe(path.characterPathId)
  } finally { await client.close() }
})
