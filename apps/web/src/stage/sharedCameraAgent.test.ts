import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { readScene } from '@camera-sdk/collaboration/domainScene.js'
import { afterEach, expect, test, vi } from 'vitest'
import {
  configureSharedModeling, createSharedAuthority, createSharedClient, type SharedActor,
} from '@dreamerbird/workbench/collaboration'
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
  return { execute, client, grants, editor, actors, authority, request, fault }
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
