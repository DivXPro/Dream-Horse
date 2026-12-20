import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { readScene } from '@camera-sdk/collaboration/domainScene.js'
import { maxBatch } from '@camera-sdk/modeling/edits.js'
import { afterEach, expect, test, vi } from 'vitest'
import {
  configureSharedIK, configureSharedModeling, createSharedAuthority, createSharedClient, type SharedActor,
} from '@dreamerbird/workbench/collaboration'
import { FullbodySolver } from '@dreamerbird/threeik/fullbody'
import { runCameraAgentCommand } from './cameraAgent.js'
import { parseCameraAgentCommand, type CameraAgentCommand } from '@dreamloom/script-core'
import {
  currentAgentCollaborationActivity,
  resetAgentCollaborationActivityBus,
  type AgentCollaborationActivity,
} from './agentCollaborationActivity.js'

afterEach(() => {
  resetAgentCollaborationActivityBus()
  vi.unstubAllGlobals()
})

const adjustedPose = JSON.stringify({ kind: 'custom', bones: {
  mixamorigHead: { position: [0, 0, 0], rotation: [0, 0, 0.8, 0.6] },
} })
vi.mock('./isolatedStageRenderer.js', () => ({
  isolatedPose: async () => ({ value: adjustedPose }),
}))

async function setup(
  canEdit = true,
  objects: Record<string, unknown> = {},
  domainContext?: Parameters<typeof createSharedAuthority>[0]['domainContext'],
) {
  const scene = 'stage'
  const authority = createSharedAuthority({
    scene, now: Date.now, ttl: 6000,
    ...(domainContext ? { domainContext } : {}),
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
  const fault = {
    dropCommitResponse: false,
    invalidateGrant: false,
    onProtocolRequest: undefined as ((request: {
      kind: string
      activity: AgentCollaborationActivity
      leaseTargets: readonly string[]
    }) => void) | undefined,
  }
  const actors = new Map<string, SharedActor>()
  const grants: SharedActor['delegation'][] = []
  let leaseTargets: readonly string[] = []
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
    if (init.signal?.aborted) throw new DOMException('The operation was aborted', 'AbortError')
    const kind = body.request.kind as string
    fault.onProtocolRequest?.({
      kind,
      activity: currentAgentCollaborationActivity(scene),
      leaseTargets,
    })
    const result = authority.handle(actor, body.request)
    if (kind === 'leave') actors.delete(actor.session)
    if (result.ok) {
      if (kind === 'commit' || kind === 'release' || kind === 'leave') leaseTargets = []
      else if (result.lease) leaseTargets = result.lease.targets
    }
    if (body.request.kind === 'commit' && fault.dropCommitResponse) {
      fault.dropCommitResponse = false
      throw new Error('response lost')
    }
    return Response.json(result)
  })
  vi.stubGlobal('fetch', request)
  const editor = { api: {}, sceneProps: {}, flushState: vi.fn() }
  const address = { sceneId: scene, dramaId: 'drama' }
  const execute = (command: CameraAgentCommand, turnId = 'turn', signal = new AbortController().signal) => runCameraAgentCommand(editor as never, {
    ...address, name: 'Stage', shared: { client, sceneUrl: '/stage' },
  }, { ...address, id: 1, turnId, command }, vi.fn(), signal, { timeSeconds: 0 })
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

test('publishes editing targets, real lease locks and clears Agent activity after commit', async () => {
  const { execute, client, authority, fault } = await setup()
  const events: Array<{
    kind: string
    activity: AgentCollaborationActivity
    leaseTargets: readonly string[]
  }> = []
  fault.onProtocolRequest = (event) => events.push(event)
  try {
    await execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 0, operation: {
      type: 'executePipe', script: 'box = primitive("box", name="Block")',
    } })
    expect(currentAgentCollaborationActivity('stage')).toEqual({ editing: false, targets: [], locked: [] })
    events.length = 0

    await execute({
      type: 'validatePipe', sceneId: 'stage', script: 'box = object("model:Block")\nbox | position(2, 0, 0)',
    })
    expect(events).toEqual([])
    expect(currentAgentCollaborationActivity('stage')).toEqual({ editing: false, targets: [], locked: [] })

    await execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 1, operation: {
      type: 'transformModel', objectId: 'model:Block', transform: { position: { x: 2, y: 0, z: 0 } },
    } })
    expect(currentAgentCollaborationActivity('stage')).toEqual({ editing: false, targets: [], locked: [] })

    const acquire = events.find((event) => event.kind === 'acquire')
    expect(acquire?.leaseTargets).toEqual([])
    const targetUid = acquire?.activity.targets[0]
    expect(targetUid).toBeTruthy()
    expect(readScene(authority.record().state).items.get(targetUid!)?.key).toBe('Block')
    expect(acquire?.activity).toEqual({ editing: true, targets: [targetUid], locked: [] })

    const commit = events.find((event) => event.kind === 'commit')
    expect(commit?.leaseTargets).toEqual([targetUid])
    expect(commit?.activity).toEqual({
      editing: true,
      targets: [targetUid],
      locked: [targetUid],
    })
    expect(commit?.activity.locked).toEqual(commit?.leaseTargets)

    expect(events.at(-1)?.kind).toBe('leave')
    expect(events.at(-1)?.activity).toEqual({ editing: false, targets: [], locked: [] })
  } finally {
    await client.close()
  }
})

test('clears Agent activity when an edit is aborted after acquiring a lease', async () => {
  const { execute, client, actors, fault } = await setup()
  const controller = new AbortController()
  fault.onProtocolRequest = ({ kind }) => {
    if (kind === 'acquire') queueMicrotask(() => controller.abort())
  }
  try {
    await expect(execute({ type: 'createCamera', sceneId: 'stage' }, 'turn', controller.signal))
      .rejects.toMatchObject({ code: 'ABORTED' })
    expect(currentAgentCollaborationActivity('stage')).toEqual({ editing: false, targets: [], locked: [] })
    expect(actors.size).toBe(0)
  } finally {
    await client.close()
  }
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
    expect(items[0]!.solid?.shape.effects?.[0]).toMatchObject({ kind: 'recipe', code: 'result = box(1,2,3)' })
    expect(items[2]!.solid?.shape.effects?.[0]).toMatchObject({ kind: 'recipe', code: 'result = cyl(0.5, 1)' })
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
    expect(currentAgentCollaborationActivity('stage')).toEqual({ editing: false, targets: [], locked: [] })
    fault.invalidateGrant = true
    await expect(execute({ type: 'createCamera', sceneId: 'stage' })).rejects.toMatchObject({ code: 'REVISION_CONFLICT' })
    expect(authority.record().audit).toHaveLength(1)
    expect(actors.size).toBe(0)
    expect(currentAgentCollaborationActivity('stage')).toEqual({ editing: false, targets: [], locked: [] })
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
      'actor = object("model:Actor")\nactor | ik("armL", [1, 1, 0], mode="local", targets=[["legL", [1, 0, 0]]])',
      'actor = object("model:Actor")\nactor | ik("armL", [1, 1, 0], rotation=[0, 0, 0, 0])',
      'actor = object("model:Actor")\nactor | ik("armL", [1, 1, 0], limits=1)',
      'actor = object("model:Actor")\nactor | fk("mixamorigHead", [0, 0, 0.5, 0.8660254], limits=1)',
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

    const limited = `actor = object("model:Actor")
actor | ik("armL", [1, 1, 0], limits=false)`
    const grantsBefore = grants.length
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: limited }))
      .resolves.toMatchObject({ steps: 2, revision: 2 })
    expect(grants).toHaveLength(grantsBefore)
    const beforeLimits = (JSON.parse(String(readScene(authority.record().state).objects.Actor!.pose)) as {
      bones: Record<string, { rotation: number[] }>
    }).bones
    await expect(execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 2,
      operation: { type: 'executePipe', script: limited },
    })).resolves.toMatchObject({ revision: 3 })
    const limitedPose = (JSON.parse(String(readScene(authority.record().state).objects.Actor!.pose)) as {
      bones: Record<string, { rotation: number[] }>
    }).bones
    expect(limitedPose['mixamorigLeftArm']!.rotation).not.toEqual(beforeLimits['mixamorigLeftArm']!.rotation)

    const rotationAngle = (rotation: number[]) => 2 * Math.acos(Math.min(1, Math.abs(rotation[3]!)))
    const unclamped = `actor = object("model:Actor")
actor | fk("mixamorigHead", [0, 0, 1, 0], limits=false)`
    await expect(execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 3,
      operation: { type: 'executePipe', script: unclamped },
    })).resolves.toMatchObject({ revision: 4 })
    const unclampedHead = (JSON.parse(String(readScene(authority.record().state).objects.Actor!.pose)) as {
      bones: Record<string, { rotation: number[] }>
    }).bones['mixamorigHead']!.rotation
    expect(rotationAngle(unclampedHead)).toBeCloseTo(Math.PI, 4)

    const clamped = `actor = object("model:Actor")
actor | fk("mixamorigHead", [0, 0, 0.7071068, 0.7071068], limits=true)`
    const grantsBeforeFk = grants.length
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: clamped }))
      .resolves.toMatchObject({ steps: 2, revision: 4 })
    expect(grants).toHaveLength(grantsBeforeFk)
    await expect(execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 4,
      operation: { type: 'executePipe', script: clamped },
    })).resolves.toMatchObject({ revision: 5 })
    const clampedHead = (JSON.parse(String(readScene(authority.record().state).objects.Actor!.pose)) as {
      bones: Record<string, { rotation: number[] }>
    }).bones['mixamorigHead']!.rotation
    expect(rotationAngle(clampedHead)).toBeLessThanOrEqual(50 * Math.PI / 180 + 1e-3)
    expect(rotationAngle(clampedHead)).toBeGreaterThan(49 * Math.PI / 180)
    expect(clampedHead).not.toEqual(unclampedHead)

    const limitedIk = `actor = object("model:Actor")
actor | ik("armL", [1, 1, 0], limits=true)`
    const beforeLimitedIk = clampedHead
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: limitedIk }))
      .resolves.toMatchObject({ steps: 2, revision: 5 })
    await expect(execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 5,
      operation: { type: 'executePipe', script: limitedIk },
    })).resolves.toMatchObject({ revision: 6 })
    const limitedIkPose = (JSON.parse(String(readScene(authority.record().state).objects.Actor!.pose)) as {
      bones: Record<string, { rotation: number[] }>
    }).bones
    expect(limitedIkPose['mixamorigLeftArm']!.rotation).not.toEqual(limitedPose['mixamorigLeftArm']!.rotation)
    expect(limitedIkPose['mixamorigHead']!.rotation).toEqual(beforeLimitedIk)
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

test('structured placeModel, placePrimitive and deleteObject commit through the shared authority', async () => {
  const context = {
    models: new Set(['figure']),
    modelSlots: new Map([['figure', ['body']]]),
  }
  const { execute, client, authority, grants } = await setup(true, {}, context)
  try {
    const placed = await execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 0, operation: {
      type: 'placeModel', assetId: 'figure', position: { x: 1, y: 2, z: 3 }, name: 'Cast',
    } })
    expect(placed).toMatchObject({
      revision: 1,
      operation: { type: 'placeModel', assetId: 'figure', name: 'Cast', objectId: 'model:Cast' },
    })
    const sceneId = 'stage'
    const placedItem = [...readScene(authority.record().state).items.values()].find(item => item.key === 'Cast')
    expect(placedItem).toMatchObject({ position: [1, 2, 3], entry: { libraryEntryId: 'figure' } })
    expect(grants.at(-1)).toMatchObject({ operations: ['place_model'], maxEdits: 1 })

    const primitive = await execute({ type: 'editStage', sceneId, expectedRevision: 1, operation: {
      type: 'placePrimitive', kind: 'box', position: { x: 0, y: 1, z: 0 }, name: 'Crate',
    } })
    expect(primitive).toMatchObject({
      revision: 2,
      operation: { type: 'placePrimitive', kind: 'box', name: 'Crate', objectId: 'model:Crate' },
    })
    const primitiveItem = [...readScene(authority.record().state).items.values()].find(item => item.key === 'Crate')
    expect(primitiveItem).toMatchObject({ position: [0, 1, 0], entry: { primitive: 'box' } })
    expect(primitiveItem!.entry.materialSlots).toEqual([expect.stringMatching(/^Primitive_box_/)])
    expect(grants.at(-1)).toMatchObject({ operations: ['place_primitive'], maxEdits: 1 })

    const deleted = await execute({ type: 'editStage', sceneId, expectedRevision: 2, operation: {
      type: 'deleteObject', objectId: 'model:Crate',
    } })
    expect(deleted).toMatchObject({ revision: 3, operation: { type: 'deleteObject', objectId: 'model:Crate' } })
    const remaining = [...readScene(authority.record().state).items.values()].map(item => item.key)
    expect(remaining).toEqual(['Cast'])
    expect(grants.at(-1)).toMatchObject({ operations: ['delete'], maxEdits: 1 })

    await expect(execute({ type: 'editStage', sceneId, expectedRevision: 3, operation: {
      type: 'deleteObject', objectId: 'model:Missing',
    } })).rejects.toMatchObject({ code: 'STAGE_OBJECT_UNAVAILABLE' })
    expect(authority.record().revision).toBe(3)
    expect(authority.record().audit.every(entry => entry.actor.type === 'agent')).toBe(true)
  } finally { await client.close() }
})

test('structured createGroup, updateGroup and deleteGroup persist outline collections with rejection guards', async () => {
  const { execute, client, authority, grants } = await setup(true, {
    Placements: { list: JSON.stringify([
      { key: 'Chair A', uid: 'chair-a', position: { x: 0, y: 0, z: 0 }, primitive: 'box' },
      { key: 'Chair B', uid: 'chair-b', position: { x: 1, y: 0, z: 0 }, primitive: 'box' },
    ]) },
  })
  const outline = () => {
    const raw = readScene(authority.record().state).objects['Workbench / Outline']?.data
    return raw
      ? JSON.parse(String(raw)) as { collections: Array<{ id: string; name: string; members: string[] }> }
      : { collections: [] }
  }
  try {
    const created = await execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 0, operation: {
      type: 'createGroup', name: 'Seats', objectIds: ['model:Chair A', 'model:Chair B'],
    } })
    if (created.type !== 'editStage' || created.operation.type !== 'createGroup') throw new Error('Missing group receipt')
    const groupId = created.operation.groupId
    expect(created.revision).toBe(1)
    expect(outline().collections).toEqual([{ id: groupId, name: 'Seats', members: ['Chair A', 'Chair B'] }])
    expect(grants.at(-1)).toMatchObject({ operations: ['collection'], maxEdits: 1 })

    await expect(execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 1, operation: {
      type: 'updateGroup', groupId, name: 'Audience',
    } })).resolves.toMatchObject({
      revision: 2, operation: { type: 'updateGroup', groupId, name: 'Audience' },
    })
    expect(outline().collections).toEqual([{ id: groupId, name: 'Audience', members: ['Chair A', 'Chair B'] }])

    await expect(execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 2, operation: {
      type: 'updateGroup', groupId, objectIds: ['model:Chair B'],
    } })).resolves.toMatchObject({
      revision: 3, operation: { type: 'updateGroup', groupId, objectIds: ['model:Chair B'] },
    })
    expect(outline().collections).toEqual([{ id: groupId, name: 'Audience', members: ['Chair B'] }])

    await expect(execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 3, operation: {
      type: 'deleteGroup', groupId,
    } })).resolves.toMatchObject({ revision: 4, operation: { type: 'deleteGroup', groupId } })
    expect(outline().collections).toEqual([])
    expect(readScene(authority.record().state).objects['Workbench / Outline']).toBeUndefined()

    await expect(execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 4, operation: {
      type: 'updateGroup', groupId: 'missing-group', name: 'Ghost',
    } })).rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
    expect(authority.record().revision).toBe(4)
  } finally { await client.close() }
})

test('structured applyPose, applyCustomPose and adjustPose write authoritative poses and pose keys', async () => {
  const { rig, pose } = humanoidRig()
  const { execute, client, authority, editor, grants } = await setup(true, {
    Placements: { list: JSON.stringify([{
      key: 'Actor', uid: 'actor', position: { x: 0, y: 0, z: 0 }, libraryEntryId: 'figure', rig,
    }]) },
    Actor: { pose },
  })
  const sit = {
    kind: 'pose', id: 'sit', name: 'Sit', rig: 'humanoid',
    bones: { mixamorigHead: { rotation: [0, 0, 1, 0] } },
  }
  Object.assign(editor.api, {
    assets: { get: async ({ assetId }: { assetId: string }) => {
      if (assetId === sit.id) return sit
      throw new Error('Missing asset ' + assetId)
    } },
  })
  const poseOf = () => {
    const value = JSON.parse(String(readScene(authority.record().state).objects.Actor!.pose)) as {
      kind: string
      bones: Record<string, { rotation: number[] }>
    }
    return value
  }
  const poseFrames = () => {
    const tracks = readScene(authority.record().state).tracks.Actor as unknown as {
      trackIdByPropPath: Record<string, string>
      trackData: Record<string, { keyframes: { byId: Record<string, { position: number; value: string }> } }>
    }
    const trackId = tracks.trackIdByPropPath['["pose"]']!
    return Object.values(tracks.trackData[trackId]!.keyframes.byId)
  }
  try {
    const applyPose = { type: 'applyPose', objectId: 'model:Actor', assetId: 'sit' } as const
    await expect(execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 0, operation: applyPose }))
      .resolves.toMatchObject({ revision: 1, operation: applyPose })
    expect(poseOf()).toMatchObject({ kind: 'custom', bones: { mixamorigHead: { rotation: [0, 0, 1, 0] } } })
    expect(grants.at(-1)).toMatchObject({ operations: ['pose_preset'], maxEdits: 1 })

    const applyCustomPose: Extract<CameraAgentCommand, { type: 'editStage' }>['operation'] = {
      type: 'applyCustomPose', objectId: 'model:Actor',
      bones: [{ name: 'mixamorigHead', rotation: [0, 0, 0.6, 0.8] }],
    }
    await expect(execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 1, operation: applyCustomPose }))
      .resolves.toMatchObject({ revision: 2, operation: applyCustomPose })
    expect(poseOf().bones['mixamorigHead']!.rotation).toEqual([0, 0, 0.6, 0.8])

    const adjustPose: Extract<CameraAgentCommand, { type: 'editStage' }>['operation'] = {
      type: 'adjustPose', objectId: 'model:Actor', mode: 'local', timeSeconds: 0,
      targets: [{ pointId: 'armL', position: { x: 1, y: 1, z: 0 } }],
    }
    const adjusted = await execute({ type: 'editStage', sceneId: 'stage', expectedRevision: 2, operation: adjustPose })
    expect(adjusted).toMatchObject({ revision: 3, operation: adjustPose })
    expect(poseFrames()).toMatchObject([{ position: 0, value: adjustedPose }])
    expect(grants.at(-1)).toMatchObject({ operations: ['pose_key'], maxEdits: 1 })
    expect(authority.record().audit.every(entry => entry.actor.type === 'agent')).toBe(true)
  } finally { await client.close() }
})

test('structured animation track, clip, blend and root motion routes commit complete updates', async () => {
  const context = {
    models: new Set(['figure']),
    modelSlots: new Map([['figure', ['body']]]),
    animationCatalog: {
      modelRigs: new Map([['figure', 'rig-human']]),
      rigBones: new Map([['rig-human', new Set(['Hips', 'Head'])]]),
      clips: new Map([
        ['walk', { rig: 'rig-human', durationMs: 2000 }],
        ['wave', { rig: 'rig-human', durationMs: 1000 }],
      ]),
    },
  }
  const { execute, client, authority, editor, grants } = await setup(true, {
    Placements: { list: JSON.stringify([{
      key: 'Actor', uid: 'actor', position: { x: 0, y: 0, z: 0 },
      libraryEntryId: 'figure', materialSlots: ['body'],
    }]) },
  }, context)
  Object.assign(editor.api, {
    assets: { get: async ({ assetId }: { assetId: string }) => ({
      kind: 'animation', id: assetId, name: assetId, duration: assetId === 'walk' ? 2 : 1,
    }) },
    sequence: { getState: async () => ({ length: 10, position: 0 }) },
  })
  const doc = () => {
    const raw = readScene(authority.record().state).objects.Actor?.animationTracks
    return raw === undefined || raw === '' ? undefined : JSON.parse(String(raw)) as {
      tracks: Array<Record<string, unknown> & { id: string; strips: Array<Record<string, unknown>> }>
    }
  }
  const edit = (expectedRevision: number, operation: unknown) => execute(parseCameraAgentCommand({
    type: 'editStage', sceneId: 'stage', expectedRevision, operation,
  }))
  try {
    const createdTrack = await edit(0, { type: 'createAnimationTrack', objectId: 'model:Actor' })
    if (createdTrack.type !== 'editStage' || createdTrack.operation.type !== 'createAnimationTrack') {
      throw new Error('Missing animation track receipt')
    }
    const trackA = createdTrack.operation.trackId
    expect(createdTrack).toMatchObject({
      revision: 1, operation: { type: 'createAnimationTrack', objectId: 'model:Actor', trackId: trackA },
    })
    expect(doc()!.tracks).toMatchObject([{ id: trackA, kind: 'bone', strips: [] }])
    expect(grants.at(-1)).toMatchObject({ operations: ['add_bone_track'], maxEdits: 1 })

    const inserted = await edit(1, {
      type: 'insertAnimationClip', objectId: 'model:Actor', trackId: trackA, assetId: 'walk',
      startMs: 0, sourceInMs: 0, sourceOutMs: 2000, repeat: 1,
    })
    if (inserted.type !== 'editStage' || inserted.operation.type !== 'insertAnimationClip') {
      throw new Error('Missing animation clip receipt')
    }
    const clipA = inserted.operation.clipId
    expect(inserted).toMatchObject({
      revision: 2,
      operation: {
        type: 'insertAnimationClip', objectId: 'model:Actor', trackId: trackA, assetId: 'walk',
        startMs: 0, sourceInMs: 0, sourceOutMs: 2000, repeat: 1, clipId: clipA,
      },
    })
    expect(doc()!.tracks[0]!.strips).toMatchObject([{
      id: clipA, assetId: 'walk', startMs: 0, sourceInMs: 0, sourceOutMs: 2000,
    }])
    expect(doc()!.tracks[0]!.strips[0]!.repeat).toBeUndefined()

    await expect(edit(2, {
      type: 'updateAnimationClip', objectId: 'model:Actor', clipId: clipA,
      startMs: 1000, sourceInMs: 500, sourceOutMs: 2000, repeat: 2,
    })).resolves.toMatchObject({
      revision: 3,
      operation: {
        type: 'updateAnimationClip', objectId: 'model:Actor', clipId: clipA,
        startMs: 1000, sourceInMs: 500, sourceOutMs: 2000, repeat: 2,
      },
    })
    expect(doc()!.tracks[0]!.strips).toMatchObject([{
      id: clipA, startMs: 1000, sourceInMs: 500, sourceOutMs: 2000, repeat: 2,
    }])

    const trackBlend = {
      type: 'setTrackBlend', objectId: 'model:Actor', trackId: trackA,
      blend: 'additive', influence: 0.5, mute: false, solo: true,
    } as const
    await expect(edit(3, trackBlend)).resolves.toMatchObject({ revision: 4, operation: trackBlend })
    expect(doc()!.tracks[0]).toMatchObject({
      id: trackA, blend: 'additive', influence: 0.5, mute: false, solo: true,
    })

    const clipBlend = {
      type: 'setClipBlend', objectId: 'model:Actor', clipId: clipA,
      influence: 0.25, mask: { weights: { Hips: 1, Head: 0.5 } },
      blendInMs: 200, blendOutMs: 400, autoCrossfade: true,
    } as const
    await expect(edit(4, clipBlend)).resolves.toMatchObject({ revision: 5, operation: clipBlend })
    expect(doc()!.tracks[0]!.strips[0]).toMatchObject({
      id: clipA, influence: 0.25, mask: { weights: { Hips: 1, Head: 0.5 } },
      blendInMs: 200, blendOutMs: 400, autoCrossfade: true,
    })

    const rootMotion = {
      type: 'setRootMotion', objectId: 'model:Actor', clipId: clipA,
      mode: 'inPlace', synchronization: 'speed',
    } as const
    await expect(edit(5, rootMotion)).resolves.toMatchObject({ revision: 6, operation: rootMotion })
    expect(doc()!.tracks[0]!.strips[0]).toMatchObject({
      id: clipA, rootMotion: { mode: 'inPlace', synchronization: 'speed' },
    })

    const createdSecond = await edit(6, { type: 'createAnimationTrack', objectId: 'model:Actor' })
    if (createdSecond.type !== 'editStage' || createdSecond.operation.type !== 'createAnimationTrack') {
      throw new Error('Missing second animation track receipt')
    }
    const trackB = createdSecond.operation.trackId
    expect(createdSecond.revision).toBe(7)
    expect(doc()!.tracks.map(track => track.id)).toEqual([trackA, trackB])

    await expect(edit(7, {
      type: 'moveAnimationClip', objectId: 'model:Actor', clipId: clipA, trackId: trackB,
    })).resolves.toMatchObject({
      revision: 8,
      operation: { type: 'moveAnimationClip', objectId: 'model:Actor', clipId: clipA, trackId: trackB },
    })
    expect(doc()!.tracks.map(track => track.id)).toEqual([trackA, trackB])
    expect(doc()!.tracks[0]!.strips).toEqual([])
    expect(doc()!.tracks[1]!.strips).toMatchObject([{ id: clipA }])

    await expect(edit(8, {
      type: 'removeAnimationTrack', objectId: 'model:Actor', trackId: trackB,
    })).resolves.toMatchObject({
      revision: 9,
      operation: { type: 'removeAnimationTrack', objectId: 'model:Actor', trackId: trackB },
    })
    expect(doc()!.tracks.map(track => track.id)).toEqual([trackA])
    expect(doc()!.tracks[0]!.strips).toEqual([])

    const insertedSecond = await edit(9, {
      type: 'insertAnimationClip', objectId: 'model:Actor', trackId: trackA, assetId: 'wave',
      startMs: 0, sourceInMs: 0, sourceOutMs: 1000, repeat: 1,
    })
    if (insertedSecond.type !== 'editStage' || insertedSecond.operation.type !== 'insertAnimationClip') {
      throw new Error('Missing second animation clip receipt')
    }
    const clipC = insertedSecond.operation.clipId
    expect(insertedSecond.revision).toBe(10)
    expect(doc()!.tracks[0]!.strips).toMatchObject([{ id: clipC, assetId: 'wave', sourceOutMs: 1000 }])

    await expect(edit(10, {
      type: 'removeAnimationClip', objectId: 'model:Actor', clipId: clipC,
    })).resolves.toMatchObject({
      revision: 11,
      operation: { type: 'removeAnimationClip', objectId: 'model:Actor', clipId: clipC },
    })
    expect(doc()).toBeUndefined()

    const applied = {
      type: 'applyAnimation', objectId: 'model:Actor', assetId: 'walk',
    } as const
    await expect(edit(11, applied)).resolves.toMatchObject({ revision: 12, operation: applied })
    const appliedDoc = doc()!
    expect(appliedDoc.tracks).toHaveLength(1)
    expect(appliedDoc.tracks[0]).toMatchObject({
      kind: 'bone', strips: [{ assetId: 'walk', startMs: 0, sourceOutMs: 2000 }],
    })
    expect(authority.record().audit.every(entry => entry.actor.type === 'agent')).toBe(true)

    await expect(edit(12, {
      type: 'removeAnimationTrack', objectId: 'model:Actor', trackId: 'missing-track',
    })).rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
    expect(authority.record().revision).toBe(12)
  } finally { await client.close() }
})

test('structured updateMaterial commits color, scalars and textures with undo, redo and invalid texture guards', async () => {
  const { execute, client, authority, grants, history } = await setup(true, {}, {
    textures: new Set(['tex-a', 'tex-b', 'tex-c']),
  })
  const edit = (expectedRevision: number, operation: unknown) => execute(parseCameraAgentCommand({
    type: 'editStage', sceneId: 'stage', expectedRevision, operation,
  }))
  try {
    const placed = await edit(0, {
      type: 'placePrimitive', kind: 'box', position: { x: 0, y: 0, z: 0 }, name: 'Crate',
    })
    expect(placed).toMatchObject({
      revision: 1, operation: { type: 'placePrimitive', objectId: 'model:Crate' },
    })
    const slot = [...readScene(authority.record().state).items.values()]
      .find(item => item.key === 'Crate')!.entry.materialSlots![0]!
    const full = {
      type: 'updateMaterial', objectId: 'model:Crate', color: '#a1b2c3', metalness: 0.2,
      roughness: 0.8, opacity: 0.9, transmission: 0.1, ior: 1.45, mapBlobId: 'tex-a',
      normalMapBlobId: 'tex-b', roughnessMapBlobId: null, metalnessMapBlobId: '',
      emissiveMapBlobId: 'tex-c',
    } as const
    await expect(edit(1, full)).resolves.toMatchObject({ revision: 2, operation: full })
    const overrides = () => readScene(authority.record().state).objects.Crate!.materialOverrides
    const expected = {
      [slot]: {
        color: '#a1b2c3', metalness: 0.2, roughness: 0.8, opacity: 0.9, transmission: 0.1,
        ior: 1.45, mapBlobId: 'tex-a', normalMapBlobId: 'tex-b', roughnessMapBlobId: '',
        metalnessMapBlobId: '', emissiveMapBlobId: 'tex-c',
      },
    }
    expect(overrides()).toEqual(expected)
    expect(grants.at(-1)).toMatchObject({ operations: ['material', 'texture'], maxEdits: 6 })
    expect(authority.record().audit.at(-1)?.actor.type).toBe('agent')

    await expect(history('undo')).resolves.toMatchObject({ ok: true })
    await client.refresh()
    expect(overrides()).toBeUndefined()
    await expect(history('redo')).resolves.toMatchObject({ ok: true })
    await client.refresh()
    expect(overrides()).toEqual(expected)

    const revision = authority.record().revision
    const cleared = {
      type: 'updateMaterial', objectId: 'model:Crate', mapBlobId: null, normalMapBlobId: '',
    } as const
    await expect(edit(revision, cleared)).resolves.toMatchObject({
      revision: revision + 1, operation: cleared,
    })
    expect(overrides()).toEqual({
      [slot]: { ...expected[slot], mapBlobId: '', normalMapBlobId: '' },
    })
    expect(grants.at(-1)).toMatchObject({ operations: ['texture'], maxEdits: 2 })

    const grantsBefore = grants.length
    const afterClear = authority.record().revision
    await expect(edit(afterClear, {
      type: 'updateMaterial', objectId: 'model:Crate', mapBlobId: 'missing-texture',
    })).rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
    expect(authority.record().revision).toBe(afterClear)
    expect(grants).toHaveLength(grantsBefore)
    expect(overrides()).toEqual({
      [slot]: { ...expected[slot], mapBlobId: '', normalMapBlobId: '' },
    })
  } finally { await client.close() }
})

test('structured updateMaterial rejects read-only actors, missing slots and malformed fields', async () => {
  const seed = {
    Placements: { list: JSON.stringify([{
      key: 'Actor', uid: 'actor', position: { x: 0, y: 0, z: 0 },
      libraryEntryId: 'figure', materialSlots: ['body'],
    }]) },
  }
  const valid = {
    type: 'updateMaterial', objectId: 'model:Actor', color: '#112233', roughness: 0.4,
  } as const
  const viewer = await setup(false, seed, { textures: new Set(['tex']) })
  try {
    await expect(viewer.execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 0, operation: valid,
    })).rejects.toMatchObject({ code: 'EDITOR_UNAVAILABLE' })
    expect(viewer.request).not.toHaveBeenCalled()
    expect(viewer.grants).toHaveLength(0)
  } finally { await viewer.client.close() }

  const bare = await setup(true, {
    Placements: { list: JSON.stringify([{
      key: 'Bare', uid: 'bare', position: { x: 0, y: 0, z: 0 }, libraryEntryId: 'figure',
    }]) },
  })
  try {
    await expect(bare.execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 0,
      operation: { type: 'updateMaterial', objectId: 'model:Bare', color: '#ffffff' },
    })).rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
    expect(bare.grants).toHaveLength(0)
    expect(bare.authority.record().revision).toBe(0)
  } finally { await bare.client.close() }

  for (const operation of [
    { type: 'updateMaterial', objectId: 'model:Actor' },
    { type: 'updateMaterial', objectId: 'camera:Actor', color: '#ffffff' },
    { type: 'updateMaterial', objectId: 'model:Actor', color: 'red' },
    { type: 'updateMaterial', objectId: 'model:Actor', metalness: 1.5 },
    { type: 'updateMaterial', objectId: 'model:Actor', ior: 0.5 },
    { type: 'updateMaterial', objectId: 'model:Actor', mapBlobId: 'a:b' },
    { type: 'updateMaterial', objectId: 'model:Actor', color: '#ffffff', unknown: true },
  ]) {
    expect(() => parseCameraAgentCommand({
      type: 'editStage', sceneId: 'stage', expectedRevision: 0, operation,
    })).toThrow()
  }
})

test('Scene Pipe material commits complete overrides and rejects invalid colors, ranges and slots', async () => {
  const { execute, client, authority, grants } = await setup(true, {}, { textures: new Set(['tex']) })
  try {
    await execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 0,
      operation: { type: 'executePipe', script: 'box = primitive("box", name="Block")' },
    })
    const slot = [...readScene(authority.record().state).items.values()]
      .find(item => item.key === 'Block')!.entry.materialSlots![0]!
    const script = `box = object("model:Block")
box | material("#a1b2c3", metalness=0.2, roughness=0.8, opacity=0.9, transmission=0.1, ior=1.45)`
    const grantsBefore = grants.length
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script }))
      .resolves.toMatchObject({ steps: 2, revision: 1 })
    expect(grants).toHaveLength(grantsBefore)
    expect(authority.record().revision).toBe(1)
    await expect(execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 1,
      operation: { type: 'executePipe', script },
    })).resolves.toMatchObject({ revision: 2 })
    expect(readScene(authority.record().state).objects.Block!.materialOverrides).toEqual({
      [slot]: {
        color: '#a1b2c3', metalness: 0.2, roughness: 0.8, opacity: 0.9, transmission: 0.1,
        ior: 1.45,
      },
    })
    expect(grants.at(-1)).toMatchObject({ operations: ['material'], maxEdits: 1 })
    for (const bad of [
      'box = object("model:Block")\nbox | material("red")',
      'box = object("model:Block")\nbox | material("#a1b2c3", metalness=1.2)',
      'box = object("model:Block")\nbox | material("#a1b2c3", ior=3)',
      'box = object("model:Block")\nbox | material("#a1b2c3", glow=true)',
      'box = object("model:Block")\nbox | material("#a1b2c3", slot=2)',
    ]) {
      await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: bad }))
        .rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
      await expect(execute({
        type: 'editStage', sceneId: 'stage', expectedRevision: 2,
        operation: { type: 'executePipe', script: bad },
      })).rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
      expect(authority.record().revision).toBe(2)
    }
  } finally { await client.close() }
})

test('Scene Pipe path and anchor transforms map axes, radians and rejection guards', async () => {
  const { execute, client, authority, grants } = await setup(true, {
    Anchors: { list: JSON.stringify(['Door']) },
    Door: { position: { x: 0, y: 0, z: 0 }, parent: '' },
  })
  try {
    await execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 0,
      operation: { type: 'executePipe', script: 'route = path([[0, 0, 0], [3, 0, 2]])' },
    })
    const pathScript = `route = object("path:route")
route | position(1, 2, 3)
 | rotate(0, 90, 0)
 | scale(2, 3, 4)`
    const grantsBefore = grants.length
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: pathScript }))
      .resolves.toMatchObject({ steps: 4, revision: 1 })
    expect(grants).toHaveLength(grantsBefore)
    await expect(execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 1,
      operation: { type: 'executePipe', script: pathScript },
    })).resolves.toMatchObject({ revision: 2 })
    expect(readScene(authority.record().state).objects.route).toMatchObject({
      position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: Math.PI / 2, z: 0 },
      scale: { x: 2, y: 3, z: 4 },
    })
    expect(grants.at(-1)).toMatchObject({ operations: ['path'] })

    const anchorScript = `door = object("anchor:Door")
door | position(4, 5, 6)`
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: anchorScript }))
      .resolves.toMatchObject({ steps: 2, revision: 2 })
    await expect(execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 2,
      operation: { type: 'executePipe', script: anchorScript },
    })).resolves.toMatchObject({ revision: 3 })
    expect(readScene(authority.record().state).objects.Door!.position).toEqual({ x: 4, y: 5, z: 6 })
    expect(grants.at(-1)).toMatchObject({ operations: ['anchor'] })

    for (const bad of [
      'door = object("anchor:Door")\ndoor | rotate(0, 90, 0)',
      'door = object("anchor:Door")\ndoor | scale(2, 2, 2)',
    ]) {
      await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: bad }))
        .rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
      await expect(execute({
        type: 'editStage', sceneId: 'stage', expectedRevision: 3,
        operation: { type: 'executePipe', script: bad },
      })).rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
    }
    expect(authority.record().revision).toBe(3)
  } finally { await client.close() }
})

test('Scene Pipe root_motion forwards settings and requires a planned animation strip', async () => {
  const context = {
    models: new Set(['figure']),
    modelSlots: new Map([['figure', ['body']]]),
    animationCatalog: {
      modelRigs: new Map([['figure', 'rig-human']]),
      rigBones: new Map([['rig-human', new Set(['Hips', 'Head'])]]),
      clips: new Map([['walk', { rig: 'rig-human', durationMs: 2000 }]]),
    },
  }
  const { execute, client, authority, editor, grants } = await setup(true, {
    Placements: { list: JSON.stringify([{
      key: 'Actor', uid: 'actor', position: { x: 0, y: 0, z: 0 },
      libraryEntryId: 'figure', materialSlots: ['body'],
    }]) },
  }, context)
  Object.assign(editor.api, {
    assets: { get: async ({ assetId }: { assetId: string }) => ({
      kind: 'animation', id: assetId, name: assetId, duration: 2,
    }) },
  })
  try {
    const script = `actor = object("model:Actor")
actor | animate("walk") | root_motion("inPlace")`
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script }))
      .resolves.toMatchObject({ steps: 3, revision: 0 })
    expect(grants).toHaveLength(0)
    await expect(execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 0,
      operation: { type: 'executePipe', script },
    })).resolves.toMatchObject({ revision: 1 })
    const doc = JSON.parse(String(readScene(authority.record().state).objects.Actor!.animationTracks))
    expect(doc.tracks).toHaveLength(1)
    expect(doc.tracks[0].strips[0]).toMatchObject({ assetId: 'walk', rootMotion: { mode: 'inPlace' } })
    expect(grants.at(-1)?.operations).toEqual(expect.arrayContaining(['add_bone_track', 'insert_strip', 'root_motion']))
    for (const bad of [
      'actor = object("model:Actor")\nactor | root_motion("inPlace")',
      'actor = object("model:Actor")\nactor | animate("walk") | root_motion("sideways")',
    ]) {
      await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: bad }))
        .rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
    }
    expect(authority.record().revision).toBe(1)
  } finally { await client.close() }
})

test('Scene Pipe meshKnife appends knife modifiers and rejects invalid path batches', async () => {
  configureSharedModeling(new WebAssembly.Instance(new WebAssembly.Module(
    readFileSync(createRequire(import.meta.url).resolve('@dreamerbird/workbench/collaboration/kernel.wasm')),
  )))
  const { execute, client, authority, grants } = await setup()
  try {
    await execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 0,
      operation: { type: 'executePipe', script: 'part = solid("result = box(1, 1, 1)")' },
    })
    const script = `part = object("model:part")
meshKnife(part, [[[-0.5, 0.25, 0.5], [0.1, 0.6, 0.5], [0.5, 0.65, 0.5]]])`
    const grantsBefore = grants.length
    await expect(execute({ type: 'validatePipe', sceneId: 'stage', script }))
      .resolves.toMatchObject({ steps: 2, revision: 1 })
    expect(grants).toHaveLength(grantsBefore)
    await expect(execute({
      type: 'editStage', sceneId: 'stage', expectedRevision: 1,
      operation: { type: 'executePipe', script },
    })).resolves.toMatchObject({ revision: 2 })
    const item = [...readScene(authority.record().state).items.values()]
      .find(candidate => candidate.key === 'part')!
    expect(item.solid!.shape.effects).toEqual(expect.arrayContaining([
      expect.objectContaining({
        enabled: true, kind: 'meshEdit', op: 'knife', anchors: [-0.5, 0.25, 0.5, 0.1, 0.6, 0.5, 0.5, 0.65, 0.5],
      }),
    ]))
    const tooMany = Array.from({ length: maxBatch + 1 }, () => '[[0, 0, 0], [1, 1, 0]]').join(', ')
    for (const bad of [
      'part = object("model:part")\nmeshKnife(part, [])',
      'part = object("model:part")\nmeshKnife(part, [[[0, 0, 0]]])',
      `part = object("model:part")\nmeshKnife(part, [${tooMany}])`,
    ]) {
      await expect(execute({ type: 'validatePipe', sceneId: 'stage', script: bad }))
        .rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
      await expect(execute({
        type: 'editStage', sceneId: 'stage', expectedRevision: 2,
        operation: { type: 'executePipe', script: bad },
      })).rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
      expect(authority.record().revision).toBe(2)
    }
  } finally { await client.close() }
})

test('structured bindPath, insertPathClip, updatePathClip and removePathClip persist with guards', async () => {
  const { execute, client, authority, grants } = await setup(true, {
    Placements: { list: JSON.stringify([{
      key: 'Actor', uid: 'actor', position: { x: 0, y: 0, z: 0 }, libraryEntryId: 'figure',
    }]) },
  })
  const edit = (expectedRevision: number, operation: unknown) => execute(parseCameraAgentCommand({
    type: 'editStage', sceneId: 'stage', expectedRevision, operation,
  }))
  const clipsOf = () => {
    const raw = readScene(authority.record().state).objects.Actor?.characterPathClips
    return raw === undefined || raw === ''
      ? { version: 2, clips: [] as Array<Record<string, unknown>> }
      : JSON.parse(String(raw)) as { version: number; clips: Array<Record<string, unknown>> }
  }
  try {
    await expect(edit(0, {
      type: 'executePipe', script: 'route = path([[0, 0, 0], [3, 0, 2]])',
    })).resolves.toMatchObject({ revision: 1 })
    const path = (JSON.parse(String(readScene(authority.record().state).objects.Paths!.list)) as Array<{
      pathKey: string
      characterPathId: string
    }>)[0]!
    const bind = {
      type: 'bindPath', objectId: 'model:Actor', pathId: 'path:route', orient: true,
      influence: 0.75, tilt: true,
    } as const
    await expect(edit(1, bind)).resolves.toMatchObject({ revision: 2, operation: bind })
    const bound = clipsOf()
    expect(bound.clips).toHaveLength(1)
    const first = bound.clips[0]!
    expect(first).toMatchObject({
      pathId: path.characterPathId, pathKey: 'route', startMs: 0, endMs: 10000, orient: null,
    })
    expect(grants.at(-1)?.operations).toEqual(['path_orientation', 'path_clip'])

    const clipId = String(first.id)
    const curve = [
      { time: 0, value: 0, interpolation: 'linear' },
      { time: 1, value: 100, interpolation: 'linear' },
    ]
    const updateClip = {
      type: 'updatePathClip', objectId: 'model:Actor', clipId, startMs: 1000, durationMs: 1000,
      orient: false, progressCurve: curve,
    } as const
    await expect(edit(2, updateClip)).resolves.toMatchObject({ revision: 3, operation: updateClip })
    expect(clipsOf().clips).toMatchObject([{
      id: clipId, pathId: path.characterPathId, startMs: 1000, endMs: 2000, orient: false,
      progressCurve: curve,
    }])
    expect(grants.at(-1)).toMatchObject({ operations: ['path_clip'] })

    await expect(edit(3, {
      type: 'insertPathClip', objectId: 'model:Actor', pathId: 'path:route',
      startMs: 1500, durationMs: 1000, orient: true,
    })).rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
    expect(authority.record().revision).toBe(3)

    const inserted = await edit(3, {
      type: 'insertPathClip', objectId: 'model:Actor', pathId: 'path:route',
      startMs: 4000, durationMs: 2000, orient: true,
    })
    if (inserted.type !== 'editStage' || inserted.operation.type !== 'insertPathClip') {
      throw new Error('Missing path clip receipt')
    }
    expect(inserted).toMatchObject({
      revision: 4,
      operation: {
        type: 'insertPathClip', objectId: 'model:Actor', pathId: 'path:route',
        startMs: 4000, durationMs: 2000, orient: true, clipId: inserted.operation.clipId,
      },
    })
    const secondId = inserted.operation.clipId
    expect(clipsOf().clips.map(clip => [clip.startMs, clip.endMs, clip.orient])).toEqual([
      [1000, 2000, false],
      [4000, 6000, true],
    ])
    expect(grants.at(-1)).toMatchObject({ operations: ['path_clip'] })

    await expect(edit(4, {
      type: 'removePathClip', objectId: 'model:Actor', clipId: secondId,
    })).resolves.toMatchObject({
      revision: 5, operation: { type: 'removePathClip', objectId: 'model:Actor', clipId: secondId },
    })
    expect(clipsOf().clips.map(clip => clip.id)).toEqual([clipId])
    await expect(edit(5, {
      type: 'removePathClip', objectId: 'model:Actor', clipId: 'missing-clip',
    })).rejects.toMatchObject({ code: 'INVALID_STAGE_EDIT' })
    expect(clipsOf().clips.map(clip => clip.id)).toEqual([clipId])
    expect(authority.record().revision).toBe(5)
    expect(authority.record().audit.every(entry => entry.actor.type === 'agent')).toBe(true)
  } finally { await client.close() }
})
