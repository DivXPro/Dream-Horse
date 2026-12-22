import { bindEdit, type SharedRequest, type SharedResult } from '@dreamerbird/workbench/collaboration'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { dramaMembers, scene3dLibraryEntries } from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const collection = '/api/dramas/w1/scenes3d'
const emptyState = {
  definitionVersion: '0.4.0',
  revisionHistory: [],
  sheetsById: {
    Scene: {
      staticOverrides: { byObject: { Placements: { list: '[]' } } },
      sequence: { type: 'PositionalSequence', length: 10, subUnitsPerUnit: 24, tracksByObject: {} },
    },
  },
}

let dir: string
let app: FastifyInstance
let url: string
let incarnation: string
let serial = 0

function openServer() {
  return buildServer({
    dbPath: join(dir, 'app.db'),
    principalProvider: {
      async resolve(request) {
        return { userId: String(request.headers['x-test-user'] ?? LOCAL_USER_ID), actorType: 'user', scopes: [] }
      },
    },
    assetStorage: createLocalObjectStorage(join(dir, 'assets')),
  })
}

async function createScene(state: unknown) {
  const created = await app.inject({ method: 'POST', url: collection, payload: { name: 'Stage' } })
  expect(created.statusCode).toBe(201)
  const sceneUrl = `${collection}/${created.json().scene.id}`
  const saved = await app.inject({
    method: 'PUT', url: sceneUrl,
    payload: { name: 'Stage', state, expectedRevision: created.json().scene.revision },
  })
  expect(saved.statusCode, saved.body).toBe(200)
  const activated = await app.inject({
    method: 'POST', url: `${sceneUrl}/activate`,
    headers: { 'if-match': `"${saved.json().scene.revision}"` }, payload: {},
  })
  expect(activated.statusCode, activated.body).toBe(200)
  url = sceneUrl
  incarnation = activated.json().incarnation as string
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'stage-real-rig-'))
  app = await openServer()
  await registerTestDramas(app, ['w1'])
  await createScene(emptyState)
})

afterEach(async () => {
  try {
    await app?.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

type PoseKeyframe = {
  id: string
  position: number
  value: string
  type: string
  handles: number[]
  connectedRight: boolean
}

type SequenceTracks = {
  trackIdByPropPath: Record<string, string>
  trackData: Record<string, { keyframes: { byId: Record<string, PoseKeyframe>; allIds: Record<string, boolean> } }>
}

type AnimationDocument = {
  version: number
  tracks: Array<{
    id: string
    kind?: string
    influence?: number
    blend?: string
    mute?: boolean
    solo?: boolean
    strips: Array<{
      id: string
      assetId: string
      actionId?: string
      baked?: boolean
      startMs: number
      sourceInMs: number
      sourceOutMs: number
      sourceDurationMs?: number
      repeat?: number
      influence?: number
      blendInMs?: number
      blendOutMs?: number
      autoCrossfade?: boolean
      mask?: { weights: Record<string, number> }
    }>
  }>
  actions?: Array<{
    id: string
    channels: Array<{
      kind: string
      boneName?: string
      keys: Array<{
        id: string
        timeMs: number
        interpolation?: string
        handles?: number[]
        componentCurves?: Record<string, { interpolation: string; handles?: number[] }>
        value: {
          position: { x: number; y: number; z: number }
          quaternion: { x: number; y: number; z: number; w: number }
          scale: { x: number; y: number; z: number }
        }
      }>
    }>
  }>
}

const readState = async () => (await app.inject({ method: 'GET', url })).json().scene.state as {
  sheetsById: {
    Scene: {
      staticOverrides: { byObject: Record<string, Record<string, unknown>> }
      sequence?: {
        type: string
        length: number
        subUnitsPerUnit?: number
        tracksByObject: Record<string, SequenceTracks>
      }
    }
  }
}

type Placement = {
  key: string
  uid: string
  poseRigId?: string
  rig?: {
    parents: Record<string, string | null>
    points: Record<string, { root: string; bone: string }>
    rest?: Record<string, { position: number[]; rotation: number[] }>
  }
}

async function placements() {
  const state = await readState()
  return JSON.parse(String(state.sheetsById.Scene.staticOverrides.byObject.Placements!.list)) as Placement[]
}

async function poseOf(key: string) {
  const state = await readState()
  const raw = state.sheetsById.Scene.staticOverrides.byObject[key]?.pose
  return JSON.parse(String(raw)) as { kind: string; bones: Record<string, { position: number[]; rotation: number[] }> }
}

async function propsOf(key: string) {
  const state = await readState()
  return state.sheetsById.Scene.staticOverrides.byObject[key] ?? {}
}

async function poseFramesOf(key: string) {
  const state = await readState()
  const tracks = state.sheetsById.Scene.sequence?.tracksByObject[key]
  const trackId = tracks?.trackIdByPropPath['["pose"]']
  if (!tracks || !trackId) return []
  const track = tracks.trackData[trackId]
  if (!track) return []
  return Object.values(track.keyframes.byId).sort((left, right) => left.position - right.position)
}

async function animationOf(key: string) {
  const state = await readState()
  const raw = state.sheetsById.Scene.staticOverrides.byObject[key]?.animationTracks
  expect(typeof raw).toBe('string')
  return JSON.parse(String(raw)) as AnimationDocument
}

async function openSession(userId = LOCAL_USER_ID, resume?: string) {
  const response = await app.inject({
    method: 'POST', url: `${url}/sessions`,
    headers: { 'x-test-user': userId }, payload: resume ? { resume } : {},
  })
  expect(response.statusCode, response.body).toBe(200)
  return response.json().sessionId as string
}

function send(sessionId: string, request: SharedRequest, userId = LOCAL_USER_ID) {
  return app.inject({
    method: 'POST', url: `${url}/protocol`,
    headers: { 'x-scene-client': sessionId, 'x-test-user': userId },
    payload: { protocol: 4, request },
  })
}

function result(response: { statusCode: number; body: string; json(): SharedResult }) {
  expect(response.statusCode, response.body).toBe(200)
  return response.json()
}

async function commit(sessionId: string, base: number, edits: ReturnType<typeof bindEdit>[], userId = LOCAL_USER_ID) {
  const acquired = result(await send(sessionId, {
    kind: 'acquire', base, incarnation, intent: { kind: 'edit', edits },
  }, userId))
  expect(acquired).toMatchObject({ ok: true, lease: expect.any(Object) })
  if (!acquired.ok || !acquired.lease) return acquired
  const committed = result(await send(sessionId, {
    kind: 'commit', id: acquired.lease.id, fence: acquired.lease.fence,
    requestId: 'real-rig-' + ++serial,
  }, userId))
  expect(committed).toMatchObject({ ok: true, receipt: { result: 'COMMITTED' } })
  return committed
}

function restPose(rig: NonNullable<Placement['rig']>) {
  return Object.fromEntries(Object.keys(rig.parents).map((name) => {
    const rest = rig.rest?.[name]
    return [name, {
      position: rest?.position ?? [0, 0, 0],
      rotation: rest?.rotation ?? [0, 0, 0, 1],
    }]
  }))
}

test('real builtin mannequins support FK, IK, mirror, concurrent editing, undo and restart recovery', async () => {
  await app.db.insert(dramaMembers).values([
    { dramaId: 'w1', userId: 'peer', role: 'editor', createdAt: 1 },
    { dramaId: 'w1', userId: 'viewer', role: 'viewer', createdAt: 1 },
  ])
  const owner = await openSession()
  const peer = await openSession('peer')
  const viewer = await openSession('viewer')

  await commit(owner, 0, [
    bindEdit('mannyMix', { operation: 'place_model', args: ['dreamhorse-mannequin-manny-mixamo', [0, 0, 0]], options: { name: 'MannyMix' } }),
    bindEdit('quinnMix', { operation: 'place_model', args: ['dreamhorse-mannequin-quinn-mixamo', [2, 0, 0]], options: { name: 'QuinnMix' } }),
    bindEdit('manny', { operation: 'place_model', args: ['dreamhorse-mannequin-manny', [-2, 0, 0]], options: { name: 'Manny' } }),
    bindEdit('quinn', { operation: 'place_model', args: ['dreamhorse-mannequin-quinn', [4, 0, 0]], options: { name: 'Quinn' } }),
  ])
  const placed = await placements()
  const mixamo = placed.find(entry => entry.uid === 'mannyMix')!
  const quinnMix = placed.find(entry => entry.uid === 'quinnMix')!
  const legacy = placed.find(entry => entry.uid === 'quinn')!
  expect(mixamo.poseRigId).toBe('rig-16a71e249f45355b')
  expect(legacy.poseRigId).toBe('rig-79f898d7e6778970')
  for (const entry of placed) {
    const root = entry.poseRigId === 'rig-16a71e249f45355b' ? 'mixamorigHips' : 'pelvis'
    expect(entry.rig?.parents).toHaveProperty(root, null)
    expect(Object.keys(entry.rig?.points ?? {})).toHaveLength(12)
    expect(Object.keys(entry.rig?.parents ?? {}).length).toBeGreaterThan(20)
  }
  expect(
    Object.entries(legacy.rig!.parents)
      .filter(([, parent]) => parent === null)
      .map(([name]) => name)
      .sort(),
  ).toEqual(['center_of_mass', 'ik_foot_root', 'ik_hand_root', 'interaction', 'pelvis'])
  expect(mixamo.rig!.points.armL).toEqual(expect.objectContaining({ root: expect.any(String), bone: expect.any(String) }))

  const grant = await app.inject({
    method: 'POST', url: `${url}/delegations`,
    payload: {
      operations: ['pose_preset', 'fk', 'ik', 'mirror_pose', 'position'],
      resources: ['*'], maxEdits: 32, ttlMs: 60_000,
    },
  })
  expect(grant.statusCode, grant.body).toBe(200)
  const agent = grant.json().sessionId as string

  const pose = restPose(mixamo.rig!)
  const quinnPose = restPose(quinnMix.rig!)
  await commit(agent, 1, [
    bindEdit('mannyMix', { operation: 'pose_preset', args: [JSON.stringify(pose)], options: { replace: true } }),
    bindEdit('quinnMix', { operation: 'pose_preset', args: [JSON.stringify(quinnPose)], options: { replace: true } }),
  ])
  const initial = await poseOf('MannyMix')
  expect(Object.keys(initial.bones)).toHaveLength(Object.keys(mixamo.rig!.parents).length)
  expect(Object.values(initial.bones).length).toBeGreaterThan(20)

  const fkBone = mixamo.rig!.points.armL!.root
  await commit(peer, 2, [
    bindEdit('mannyMix', { operation: 'fk', args: [fkBone, [0, 0, 0.3826834, 0.9238795]] }),
  ], 'peer')
  const afterFk = await poseOf('MannyMix')
  expect(afterFk.bones[fkBone]!.rotation).not.toEqual(initial.bones[fkBone]!.rotation)

  await commit(agent, 3, [
    bindEdit('mannyMix', {
      operation: 'ik', args: ['armL', [0.4, 1.2, 0.2]],
      options: { mode: 'local', rotation: [0, 0, 0.7071068, 0.7071068] },
    }),
    bindEdit('mannyMix', {
      operation: 'ik', args: ['armR', [0.5, 1.1, 0.3]],
      options: { mode: 'fullbody', targets: JSON.stringify([['legR', [0.2, 0.1, 0.3]]]) },
    }),
  ])
  const afterIk = await poseOf('MannyMix')
  expect(afterIk.bones).not.toEqual(afterFk.bones)

  await commit(owner, 4, [
    bindEdit('mannyMix', { operation: 'mirror_pose', args: ['swap'] }),
  ])
  const afterMirror = await poseOf('MannyMix')
  expect(afterMirror.bones).not.toEqual(afterIk.bones)

  const currentRevision = 5
  const humanLease = result(await send(owner, {
    kind: 'acquire', base: currentRevision, incarnation,
    intent: { kind: 'edit', edits: [bindEdit('mannyMix', { operation: 'mirror_pose', args: ['leftToRight'] })] },
  }))
  const agentLease = result(await send(agent, {
    kind: 'acquire', base: currentRevision, incarnation,
    intent: { kind: 'edit', edits: [bindEdit('quinnMix', { operation: 'position', args: [3, 0, 0] })] },
  }))
  expect(humanLease).toMatchObject({ ok: true, lease: expect.any(Object) })
  expect(agentLease).toMatchObject({ ok: true, lease: expect.any(Object) })
  if (!humanLease.ok || !humanLease.lease || !agentLease.ok || !agentLease.lease) throw new Error('missing leases')
  expect(result(await send(owner, {
    kind: 'commit', id: humanLease.lease.id, fence: humanLease.lease.fence, requestId: 'real-rig-parallel-human',
  }))).toMatchObject({ ok: true, receipt: { revision: 6, result: 'COMMITTED' } })
  expect(result(await send(agent, {
    kind: 'commit', id: agentLease.lease.id, fence: agentLease.lease.fence, requestId: 'real-rig-parallel-agent',
  }))).toMatchObject({ ok: true, receipt: { revision: 7, result: 'COMMITTED' } })

  const contention = result(await send(owner, {
    kind: 'acquire', base: 7, incarnation,
    intent: { kind: 'edit', edits: [bindEdit('mannyMix', { operation: 'fk', args: [fkBone, [0, 0, 0, 1]] })] },
  }))
  expect(contention).toMatchObject({ ok: true, lease: expect.any(Object) })
  if (!contention.ok || !contention.lease) throw new Error('missing contention lease')
  const blocked = result(await send(agent, {
    kind: 'acquire', base: 7, incarnation,
    intent: { kind: 'edit', edits: [bindEdit('mannyMix', { operation: 'fk', args: [fkBone, [0, 0, 0.7071068, 0.7071068]] })] },
  }))
  expect(blocked).toMatchObject({ ok: false, code: 'LOCKED' })
  result(await send(owner, {
    kind: 'release', id: contention.lease.id, fence: contention.lease.fence,
  }))
  expect((await send(viewer, {
    kind: 'acquire', base: 7, incarnation,
    intent: { kind: 'edit', edits: [bindEdit('quinnMix', { operation: 'position', args: [9, 0, 0] })] },
  }, 'viewer')).statusCode).toBe(403)
  const viewed = result(await send(viewer, { kind: 'inspect' }, 'viewer'))
  expect(viewed.ok && viewed.status?.canEdit).toBe(false)

  const positionBeforeUndo = await commit(peer, 7, [
    bindEdit('quinnMix', { operation: 'position', args: [9, 0, 0] }),
  ], 'peer')
  expect(positionBeforeUndo).toMatchObject({ ok: true, receipt: { revision: 8 } })
  const stale = result(await send(agent, {
    kind: 'acquire', base: 7, incarnation,
    intent: { kind: 'edit', edits: [bindEdit('quinnMix', { operation: 'position', args: [1, 0, 0] })] },
  }))
  expect(stale).toMatchObject({ ok: false, code: 'CONFLICT' })
  const undo = result(await send(peer, { kind: 'acquire', base: 8, incarnation, intent: { kind: 'undo' } }, 'peer'))
  expect(undo).toMatchObject({ ok: true, lease: expect.any(Object) })
  if (!undo.ok || !undo.lease) throw new Error('missing undo lease')
  expect(result(await send(peer, {
    kind: 'commit', id: undo.lease.id, fence: undo.lease.fence, requestId: 'real-rig-undo',
  }, 'peer'))).toMatchObject({ ok: true, receipt: { revision: 9 } })
  const redo = result(await send(peer, { kind: 'acquire', base: 9, incarnation, intent: { kind: 'redo' } }, 'peer'))
  expect(redo).toMatchObject({ ok: true, lease: expect.any(Object) })
  if (!redo.ok || !redo.lease) throw new Error('missing redo lease')
  expect(result(await send(peer, {
    kind: 'commit', id: redo.lease.id, fence: redo.lease.fence, requestId: 'real-rig-redo',
  }, 'peer'))).toMatchObject({ ok: true, receipt: { revision: 10 } })
  const savedPose = await poseOf('MannyMix')
  const savedQuinnPose = await poseOf('QuinnMix')

  await app.inject({
    method: 'DELETE', url: `${url}/delegations/${agent}`,
  })
  expect((await send(agent, {
    kind: 'acquire', base: 10, incarnation,
    intent: { kind: 'edit', edits: [bindEdit('mannyMix', { operation: 'mirror_pose', args: ['swap'] })] },
  })).statusCode).toBe(403)

  await app.close()
  app = await openServer()
  const reopened = await openSession()
  expect(await poseOf('MannyMix')).toEqual(savedPose)
  expect(await poseOf('QuinnMix')).toEqual(savedQuinnPose)
  const restarted = result(await send(reopened, { kind: 'snapshot' }))
  expect(restarted.ok && restarted.snapshot?.revision).toBe(10)
  const nextEdit = await commit(reopened, 10, [
    bindEdit('mannyMix', { operation: 'fk', args: [fkBone, [0, 0, 0, 1]] }),
  ])
  expect(nextEdit).toMatchObject({ ok: true, receipt: { revision: 11 } })
  expect((await poseOf('MannyMix')).bones[fkBone]!.rotation).toEqual([0, 0, 0, 1])
})

test('multi-root legacy mannequin supports authoritative local and fullbody IK', async () => {
  const sessionId = await openSession()
  await commit(sessionId, 0, [
    bindEdit('legacyIk', {
      operation: 'place_model',
      args: ['dreamhorse-mannequin-manny', [0, 0, 0]],
      options: { name: 'LegacyIk' },
    }),
  ])
  const entry = (await placements()).find(item => item.uid === 'legacyIk')!
  await commit(sessionId, 1, [
    bindEdit('legacyIk', {
      operation: 'pose_preset',
      args: [JSON.stringify(restPose(entry.rig!))],
      options: { replace: true },
    }),
  ])
  const rest = await poseOf('LegacyIk')
  await commit(sessionId, 2, [
    bindEdit('legacyIk', {
      operation: 'ik',
      args: ['armL', [0.45, 1.2, 0.25]],
      options: { mode: 'local', rotation: [0, 0, 0.7071068, 0.7071068] },
    }),
    bindEdit('legacyIk', {
      operation: 'ik',
      args: ['armR', [0.5, 1.1, 0.35]],
      options: { mode: 'fullbody', targets: JSON.stringify([['legR', [0.2, 0.1, 0.3]]]) },
    }),
  ])
  const posed = await poseOf('LegacyIk')
  expect(posed.bones).not.toEqual(rest.bones)
  expect(posed.bones[entry.rig!.points.armL!.root]!.rotation).not.toEqual(
    rest.bones[entry.rig!.points.armL!.root]!.rotation,
  )
  expect(posed.bones[entry.rig!.points.armR!.root]!.rotation).not.toEqual(
    rest.bones[entry.rig!.points.armR!.root]!.rotation,
  )
  expect(posed.bones[entry.rig!.points.legR!.root]!.rotation).not.toEqual(
    rest.bones[entry.rig!.points.legR!.root]!.rotation,
  )
})

test('a pre-protocol scene with a builtin character receives its authoritative rig on activation', async () => {
  const legacyState = {
    definitionVersion: '0.4.0',
    revisionHistory: [],
    sheetsById: {
      Scene: {
        staticOverrides: {
          byObject: {
            Placements: {
              list: JSON.stringify([{
                key: 'Legacy', uid: 'legacy', libraryEntryId: 'dreamhorse-mannequin-quinn',
                position: { x: 0, y: 0, z: 0 }, poseRigId: 'rig-79f898d7e6778970',
              }]),
            },
            Legacy: {},
          },
        },
        sequence: { type: 'PositionalSequence', length: 10, subUnitsPerUnit: 24, tracksByObject: {} },
      },
    },
  }
  await createScene(legacyState)
  const entry = (await placements()).find(item => item.uid === 'legacy')!
  expect(entry.poseRigId).toBe('rig-79f898d7e6778970')
  expect(Object.keys(entry.rig?.points ?? {})).toHaveLength(12)
  expect(Object.keys(entry.rig?.parents ?? {}).length).toBeGreaterThan(20)
  const sessionId = await openSession()
  await commit(sessionId, 0, [
    bindEdit('legacy', {
      operation: 'pose_preset',
      args: [JSON.stringify(restPose(entry.rig!))],
      options: { replace: true },
    }),
  ])
  expect(Object.keys((await poseOf('Legacy')).bones).length).toBeGreaterThan(20)
})

test('builtin mannequin stores preset and custom poses, timed pose keys and human-agent edits across resume', async () => {
  await app.db.insert(dramaMembers).values({ dramaId: 'w1', userId: 'peer', role: 'editor', createdAt: 1 })
  const owner = await openSession()
  const peer = await openSession('peer')
  const grant = await app.inject({
    method: 'POST', url: `${url}/delegations`,
    payload: {
      operations: ['pose_preset', 'pose_key'],
      resources: ['*'], maxEdits: 32, ttlMs: 60_000,
    },
  })
  expect(grant.statusCode, grant.body).toBe(200)
  const agent = grant.json().sessionId as string

  expect(await commit(owner, 0, [
    bindEdit('mannyMix', {
      operation: 'place_model',
      args: ['dreamhorse-mannequin-manny-mixamo', [0, 0, 0]],
      options: { name: 'MannyMix' },
    }),
  ])).toMatchObject({ ok: true, receipt: { revision: 1 } })
  const entry = (await placements()).find(item => item.uid === 'mannyMix')!
  expect(entry.poseRigId).toBe('rig-16a71e249f45355b')
  const rig = entry.rig!
  const bone = rig.points.armL!.root
  const rest = restPose(rig)

  expect(await commit(agent, 1, [
    bindEdit('mannyMix', {
      operation: 'pose_preset', args: [JSON.stringify(rest)], options: { replace: true },
    }),
  ])).toMatchObject({ ok: true, receipt: { revision: 2 } })
  const presetPose = await poseOf('MannyMix')
  expect(presetPose).toEqual({ kind: 'custom', bones: rest })
  expect(Object.keys(presetPose.bones).length).toBeGreaterThan(20)

  const customRotation = [0, 0, 0.3826834, 0.9238795]
  expect(await commit(peer, 2, [
    bindEdit('mannyMix', {
      operation: 'pose_preset',
      args: [JSON.stringify({ [bone]: { rotation: customRotation } })],
    }),
  ], 'peer')).toMatchObject({ ok: true, receipt: { revision: 3 } })
  const customPose = await poseOf('MannyMix')
  expect(customPose).toEqual({
    kind: 'custom',
    bones: { ...rest, [bone]: { ...rest[bone]!, rotation: customRotation } },
  })
  const customPoseJson = JSON.stringify(customPose)

  const keyedRotation = [0, 0, 0.258819, 0.9659258]
  const keyedPose = JSON.stringify({
    kind: 'custom',
    bones: { ...rest, [bone]: { ...rest[bone]!, rotation: keyedRotation } },
  })
  expect(await commit(agent, 3, [
    bindEdit('mannyMix', {
      operation: 'pose_key', args: ['add_key', 'pose', 'pose-action', 1.5, keyedPose],
    }),
  ])).toMatchObject({ ok: true, receipt: { revision: 4 } })
  expect(await poseFramesOf('MannyMix')).toMatchObject([
    { id: 'pose-action', position: 1.5, value: keyedPose },
  ])
  expect((await propsOf('MannyMix')).defaultPose).toBe(customPoseJson)

  const adjustedRotation = [0, 0, 0.1305262, 0.9914449]
  const adjustedPose = JSON.stringify({
    kind: 'custom',
    bones: { ...rest, [bone]: { ...rest[bone]!, rotation: adjustedRotation } },
  })
  expect(await commit(peer, 4, [
    bindEdit('mannyMix', {
      operation: 'pose_key', args: ['key', 'pose', 'pose-action', adjustedPose],
    }),
  ], 'peer')).toMatchObject({ ok: true, receipt: { revision: 5 } })
  expect(await poseFramesOf('MannyMix')).toMatchObject([
    { id: 'pose-action', position: 1.5, value: adjustedPose },
  ])
  expect(await poseOf('MannyMix')).toEqual(customPose)

  const laterPose = JSON.stringify({ kind: 'custom', bones: rest })
  expect(await commit(owner, 5, [
    bindEdit('mannyMix', {
      operation: 'pose_key', args: ['add_key', 'pose', 'pose-later', 4, laterPose],
    }),
  ])).toMatchObject({ ok: true, receipt: { revision: 6 } })
  const savedFrames = (await poseFramesOf('MannyMix')).map(frame => [frame.id, frame.position, frame.value])
  expect(savedFrames).toEqual([
    ['pose-action', 1.5, adjustedPose],
    ['pose-later', 4, laterPose],
  ])
  const savedState = await readState()
  const savedSequence = savedState.sheetsById.Scene.sequence!
  expect(savedSequence).toMatchObject({ type: 'PositionalSequence', length: 10, subUnitsPerUnit: 24 })
  expect(savedSequence.tracksByObject.MannyMix?.trackIdByPropPath['["pose"]']).toBe('curve-pose')
  expect(savedState.sheetsById.Scene.staticOverrides.byObject.MannyMix?.pose).toBe(customPoseJson)

  await app.close()
  app = await openServer()
  const resumed = await openSession('peer', peer)
  expect(resumed).toBe(peer)
  expect(await readState()).toEqual(savedState)
  expect(result(await send(resumed, { kind: 'snapshot' }, 'peer'))).toMatchObject({
    ok: true, snapshot: { revision: 6 },
  })
  expect(await poseOf('MannyMix')).toEqual(customPose)
  const restoredFrames = await poseFramesOf('MannyMix')
  expect(restoredFrames.map(frame => [frame.id, frame.position, frame.value])).toEqual(savedFrames)
  expect(restoredFrames.every(frame => frame.position >= 0 && frame.position <= savedSequence.length)).toBe(true)

  expect(await commit(resumed, 6, [
    bindEdit('mannyMix', {
      operation: 'pose_key', args: ['add_key', 'pose', 'pose-resumed', 7, keyedPose],
    }),
  ], 'peer')).toMatchObject({ ok: true, receipt: { revision: 7 } })
  expect((await poseFramesOf('MannyMix')).map(frame => frame.position)).toEqual([1.5, 4, 7])
})

test('builtin mannequin supports registered clips, blend layers, component curves, multi-key transactions and restart recovery', async () => {
  await app.db.insert(dramaMembers).values({ dramaId: 'w1', userId: 'peer', role: 'editor', createdAt: 1 })
  await app.db.insert(scene3dLibraryEntries).values({
    id: 'stageasset_mixamo_walk',
    dramaId: 'w1',
    kind: 'animation',
    name: 'Mixamo Walk',
    scope: 'drama',
    entryJson: {
      id: 'stageasset_mixamo_walk',
      kind: 'animation',
      name: 'Mixamo Walk',
      rig: 'rig-16a71e249f45355b',
      duration: 2,
    },
    blobRefsJson: [],
    createdAt: 1,
    updatedAt: 1,
  })
  const owner = await openSession()
  const peer = await openSession('peer')
  const grant = await app.inject({
    method: 'POST', url: `${url}/delegations`,
    payload: {
      operations: ['pose_preset', 'add_bone_track', 'insert_strip', 'action_key', 'blend_track', 'blend_strip'],
      resources: ['*'], maxEdits: 32, ttlMs: 60_000,
    },
  })
  expect(grant.statusCode, grant.body).toBe(200)
  const agent = grant.json().sessionId as string

  expect(await commit(owner, 0, [
    bindEdit('mannyMix', {
      operation: 'place_model',
      args: ['dreamhorse-mannequin-manny-mixamo', [0, 0, 0]],
      options: { name: 'MannyMix' },
    }),
  ])).toMatchObject({ ok: true, receipt: { revision: 1 } })
  const entry = (await placements()).find(item => item.uid === 'mannyMix')!
  const rig = entry.rig!
  const rest = restPose(rig)
  const bone = rig.points.armL!.root
  const spine = Object.keys(rig.parents).find(name => /spine/i.test(name)) ?? Object.keys(rig.parents)[1]!

  expect(await commit(agent, 1, [
    bindEdit('mannyMix', {
      operation: 'pose_preset', args: [JSON.stringify(rest)], options: { replace: true },
    }),
  ])).toMatchObject({ ok: true, receipt: { revision: 2 } })
  const keyedRest = JSON.stringify({ kind: 'custom', bones: rest })
  expect(await commit(peer, 2, [
    bindEdit('mannyMix', {
      operation: 'pose_key', args: ['add_key', 'pose', 'pose-clip', 1.5, keyedRest],
    }),
  ], 'peer')).toMatchObject({ ok: true, receipt: { revision: 3 } })

  expect(await commit(agent, 3, [
    bindEdit('mannyMix', { operation: 'add_bone_track', args: ['base'] }),
    bindEdit('mannyMix', {
      operation: 'insert_strip', args: ['base', 'walk', 'stageasset_mixamo_walk', 0, 1800, 1],
    }),
  ])).toMatchObject({ ok: true, receipt: { revision: 4 } })

  expect(await commit(peer, 4, [
    bindEdit('mannyMix', {
      operation: 'action_create',
      args: ['acting', 'closeup', 'reach', 0, 3, `bone:${bone}`, [0, 0, 0], [0, 0, 0, 1], [1, 1, 1]],
    }),
  ], 'peer')).toMatchObject({ ok: true, receipt: { revision: 5 } })

  expect(await commit(agent, 5, [
    bindEdit('mannyMix', {
      operation: 'action_key',
      args: [`bone:${bone}`, 0.8, [0.1, 0.4, 0.2], [0, 0, 0, 1], [1, 1, 1]],
      options: {
        strip: 'closeup', keyId: 'middle', interpolation: 'bezier', handles: [0.2, 0, 0.8, 1],
        componentCurves: JSON.stringify({ 'position.x': { interpolation: 'hold' } }),
      },
    }),
    bindEdit('mannyMix', {
      operation: 'action_key',
      args: [`bone:${bone}`, 1.6, [0.2, 0.6, 0.1], [0, 0, 1, 0], [1, 1, 1]],
      options: { strip: 'closeup', keyId: 'end' },
    }),
  ])).toMatchObject({ ok: true, receipt: { revision: 6 } })

  expect(await commit(agent, 6, [
    bindEdit('mannyMix', {
      operation: 'blend_track', args: ['base'],
      options: { mode: 'additive', weight: 0.65, mute: false, solo: false },
    }),
    bindEdit('mannyMix', {
      operation: 'blend_track', args: ['acting'],
      options: { mode: 'replace', weight: 0.9, mute: false, solo: false },
    }),
    bindEdit('mannyMix', {
      operation: 'blend_strip', args: ['walk'],
      options: {
        influence: 0.42, fade_in: 0.12, fade_out: 0.24,
        mask: [[spine, 0.5]], auto_crossfade: false,
      },
    }),
    bindEdit('mannyMix', {
      operation: 'blend_strip', args: ['closeup'],
      options: { influence: 0.8, fade_in: 0.05, fade_out: 0.1 },
    }),
  ])).toMatchObject({ ok: true, receipt: { revision: 7 } })

  expect(await commit(owner, 7, [
    bindEdit('mannyMix', {
      operation: 'action_move', args: [`bone:${bone}`, 0.8, 1], options: { strip: 'closeup' },
    }),
    bindEdit('mannyMix', {
      operation: 'action_move', args: [`bone:${bone}`, 1.6, 2], options: { strip: 'closeup' },
    }),
  ])).toMatchObject({ ok: true, receipt: { revision: 8 } })

  expect(await poseOf('MannyMix')).toEqual({ kind: 'custom', bones: rest })
  expect((await poseFramesOf('MannyMix')).map(frame => [frame.id, frame.position, frame.value])).toEqual([
    ['pose-clip', 1.5, keyedRest],
  ])
  const savedState = await readState()
  const savedSequence = savedState.sheetsById.Scene.sequence!
  expect(savedSequence).toMatchObject({ type: 'PositionalSequence', length: 10, subUnitsPerUnit: 24 })
  const savedAnimation = await animationOf('MannyMix')
  const base = savedAnimation.tracks.find(track => track.id === 'base')!
  expect(base).toMatchObject({ kind: 'bone', influence: 0.65, blend: 'additive', mute: false, solo: false })
  expect(base.strips[0]).toMatchObject({
    id: 'walk', assetId: 'stageasset_mixamo_walk', startMs: 0, sourceInMs: 0,
    sourceOutMs: 1800, sourceDurationMs: 2000, influence: 0.42,
    blendInMs: 120, blendOutMs: 240, autoCrossfade: false,
    mask: { weights: { [spine]: 0.5 } },
  })
  const acting = savedAnimation.tracks.find(track => track.id === 'acting')!
  expect(acting).toMatchObject({ kind: 'bone', influence: 0.9, blend: 'replace', mute: false, solo: false })
  expect(acting.strips[0]).toMatchObject({
    id: 'closeup', actionId: 'reach', baked: true, startMs: 0, sourceInMs: 0,
    sourceOutMs: 3000, sourceDurationMs: 3000, influence: 0.8, blendInMs: 50, blendOutMs: 100,
  })
  const action = savedAnimation.actions!.find(item => item.id === 'reach')!
  expect(action.channels).toMatchObject([{ kind: 'bone', boneName: bone }])
  const keys = action.channels[0]!.keys
  expect(keys.map(key => [key.id, key.timeMs])).toEqual([['first', 0], ['middle', 1000], ['end', 2000]])
  expect(keys[0]!.value).toEqual({
    position: { x: 0, y: 0, z: 0 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    scale: { x: 1, y: 1, z: 1 },
  })
  expect(keys[1]).toMatchObject({
    id: 'middle', timeMs: 1000, interpolation: 'bezier', handles: [0.2, 0, 0.8, 1],
    componentCurves: { 'position.x': { interpolation: 'hold' } },
    value: {
      position: { x: 0.1, y: 0.4, z: 0.2 },
      quaternion: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 },
    },
  })
  expect(keys[2]).toMatchObject({
    id: 'end', timeMs: 2000,
    value: {
      position: { x: 0.2, y: 0.6, z: 0.1 },
      quaternion: { x: 0, y: 0, z: 1, w: 0 },
      scale: { x: 1, y: 1, z: 1 },
    },
  })
  expect(base.strips[0]!.startMs + base.strips[0]!.sourceOutMs).toBeLessThanOrEqual(savedSequence.length * 1000)
  expect(acting.strips[0]!.startMs + acting.strips[0]!.sourceOutMs).toBeLessThanOrEqual(savedSequence.length * 1000)
  expect(keys.every(key => key.timeMs >= acting.strips[0]!.startMs && key.timeMs <= acting.strips[0]!.sourceOutMs)).toBe(true)
  expect((await poseFramesOf('MannyMix')).every(frame => frame.position >= 0 && frame.position <= savedSequence.length)).toBe(true)

  await app.close()
  app = await openServer()
  const resumed = await openSession('peer', peer)
  expect(resumed).toBe(peer)
  expect(await readState()).toEqual(savedState)
  expect(result(await send(resumed, { kind: 'snapshot' }, 'peer'))).toMatchObject({
    ok: true, snapshot: { revision: 8 },
  })
  expect(await poseOf('MannyMix')).toEqual({ kind: 'custom', bones: rest })
  expect((await poseFramesOf('MannyMix')).map(frame => [frame.id, frame.position, frame.value])).toEqual([
    ['pose-clip', 1.5, keyedRest],
  ])
  expect(await animationOf('MannyMix')).toEqual(savedAnimation)
})

test('bundled Female and Male can be placed, saved and reopened without database library rows', async () => {
  const session = await openSession()
  const position = [5.426697551907132, 0, 17.769936819708924]
  const female = 'seed-model-a61fa9b1cc08f6d6'
  const male = 'seed-model-fc55d96ed9b27445'
  await commit(session, 0, [
    bindEdit('Bl3f4fUAo4n28OyN1z5oa', { operation: 'place_model', args: [female, position], options: { name: 'Female' } }),
    bindEdit('male', { operation: 'place_model', args: [male, [1, 0, 2]], options: { name: 'Male' } }),
  ])
  await app.close()
  app = await openServer()
  const state = await readState()
  const entries = JSON.parse(String(state.sheetsById.Scene.staticOverrides.byObject.Placements!.list))
  expect(entries).toMatchObject([
    { key: 'Female', libraryEntryId: female, position: { x: position[0], y: 0, z: position[2] } },
    { key: 'Male', libraryEntryId: male },
  ])
  for (const entry of entries) expect(Object.keys(entry.rig.parents)).toHaveLength(65)
})

test('placement refusal carries a safe reason through the desktop protocol', async () => {
  const session = await openSession()
  const edit = bindEdit('missing', { operation: 'place_model', args: ['seed-model-missing', [0, 0, 0]], options: { name: 'Female' } })
  const response = result(await send(session, { kind: 'acquire', base: 0, incarnation, intent: { kind: 'edit', edits: [edit] } }))
  expect(response).toMatchObject({ ok: false, code: 'INVALID', details: { reason: 'modelUnavailable' } })
})
