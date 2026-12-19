import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { SharedRequest, SharedResult } from '@dreamerbird/workbench/collaboration'
import { scene3dScenes } from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const collection = '/api/dramas/w1/scenes3d'
const baseState = {
  definitionVersion: '0.4.0',
  revisionHistory: [],
  sheetsById: {
    Scene: {
      staticOverrides: {
        byObject: {
          Placements: { list: JSON.stringify([{ key: 'Box', position: { x: 0, y: 0, z: 0 }, primitive: 'box', uid: 'box' }]) },
          Box: { position: { x: 0, y: 0, z: 0 } },
        },
      },
    },
  },
}

let dir: string
let app: FastifyInstance
let url: string
let incarnation: string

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

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'stage-model-blob-'))
  app = await openServer()
  await registerTestDramas(app, ['w1', 'w2'])
  const created = await app.inject({ method: 'POST', url: collection, payload: { name: 'Stage' } })
  expect(created.statusCode).toBe(201)
  url = `${collection}/${created.json().scene.id}`
  const saved = await app.inject({
    method: 'PUT',
    url,
    payload: { name: 'Stage', state: baseState, expectedRevision: 1 },
  })
  expect(saved.statusCode, saved.body).toBe(200)
  const activated = await app.inject({
    method: 'POST',
    url: `${url}/activate`,
    headers: { 'if-match': '"2"' },
    payload: {},
  })
  expect(activated.statusCode, activated.body).toBe(200)
  incarnation = activated.json().incarnation
})

afterEach(async () => {
  try {
    await app?.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

async function openSession(sceneUrl: string, userId = LOCAL_USER_ID, resume?: string) {
  const response = await app.inject({
    method: 'POST',
    url: `${sceneUrl}/sessions`,
    headers: { 'x-test-user': userId },
    payload: resume ? { resume } : {},
  })
  expect(response.statusCode, response.body).toBe(200)
  return response.json().sessionId as string
}

function protocol(sceneUrl: string, sessionId: string, request: SharedRequest, userId = LOCAL_USER_ID) {
  return app.inject({
    method: 'POST',
    url: `${sceneUrl}/protocol`,
    headers: { 'x-scene-client': sessionId, 'x-test-user': userId },
    payload: { protocol: 4, request },
  })
}

function sha256(data: Buffer) {
  return createHash('sha256').update(data).digest('hex')
}

function largeGlb(totalBytes: number) {
  let binaryLength = totalBytes - 256
  let json = ''
  for (let attempt = 0; attempt < 8; attempt++) {
    const document = {
      asset: { version: '2.0' },
      buffers: [{ byteLength: binaryLength }],
      bufferViews: [{ buffer: 0, byteLength: 36 }],
      accessors: [{
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [1, 1, 0],
      }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
    }
    json = JSON.stringify(document)
    json = json.padEnd(4 * Math.ceil(Buffer.byteLength(json) / 4))
    const next = totalBytes - 20 - Buffer.byteLength(json) - 8
    if (next === binaryLength) break
    binaryLength = next
  }
  const jsonBytes = Buffer.from(json)
  const glb = Buffer.alloc(totalBytes)
  glb.writeUInt32LE(0x46546c67, 0)
  glb.writeUInt32LE(2, 4)
  glb.writeUInt32LE(totalBytes, 8)
  glb.writeUInt32LE(jsonBytes.length, 12)
  glb.writeUInt32LE(0x4e4f534a, 16)
  jsonBytes.copy(glb, 20)
  const binaryHeader = 20 + jsonBytes.length
  glb.writeUInt32LE(binaryLength, binaryHeader)
  glb.writeUInt32LE(0x004e4942, binaryHeader + 4)
  const positions = binaryHeader + 8
  for (const [index, value] of [0, 0, 0, 1, 0, 0, 0, 1, 0].entries())
    glb.writeFloatLE(value, positions + index * 4)
  return glb
}

async function uploadChunked(dramaId: string, data: Buffer) {
  const root = `/api/dramas/${dramaId}/stage-library`
  const created = await app.inject({
    method: 'POST',
    url: `${root}/uploads`,
    payload: {
      sizeBytes: data.byteLength,
      sha256: sha256(data),
      mimeType: 'model/gltf-binary',
      chunkSize: Math.min(4 * 1024 * 1024, data.byteLength),
    },
  })
  expect(created.statusCode, created.body).toBe(201)
  const { uploadId, chunkSize, chunkCount } = created.json()
  for (let index = 0; index < chunkCount; index++) {
    const chunk = data.subarray(index * chunkSize, Math.min(data.byteLength, (index + 1) * chunkSize))
    const uploaded = await app.inject({
      method: 'PUT',
      url: `${root}/uploads/${uploadId}/chunks/${index}`,
      headers: {
        'content-type': 'application/octet-stream',
        'x-chunk-sha256': sha256(chunk),
      },
      payload: chunk,
    })
    expect(uploaded.statusCode, uploaded.body).toBe(200)
  }
  const completed = await app.inject({
    method: 'POST',
    url: `${root}/uploads/${uploadId}/complete`,
  })
  expect(completed.statusCode, completed.body).toBe(200)
  return completed.json().blobId as string
}

test('protocol 4 imports a 5 MiB model by stable blob reference and keeps it through restart, undo and redo', async () => {
  const data = largeGlb(5 * 1024 * 1024)
  const blobId = await uploadChunked('w1', data)
  expect(blobId).toBe(sha256(data))
  const sessionId = await openSession(url)
  const edit = {
    uid: `model-${blobId}`,
    source: 'target | import_asset("Large 5", "static", 0, 3, 123)',
    blobId,
  }
  const acquiredResponse = await protocol(url, sessionId, {
    kind: 'acquire',
    base: 0,
    incarnation,
    intent: { kind: 'edit', edits: [edit] },
  })
  expect(acquiredResponse.statusCode, acquiredResponse.body).toBe(200)
  const acquired = acquiredResponse.json<SharedResult>()
  expect(acquired.ok, acquiredResponse.body).toBe(true)
  if (!acquired.ok || !acquired.lease) throw new Error('missing lease')
  const committedResponse = await protocol(url, sessionId, {
    kind: 'commit',
    id: acquired.lease.id,
    fence: acquired.lease.fence,
    requestId: `import-5-${blobId.slice(0, 8)}`,
  })
  expect(committedResponse.statusCode, committedResponse.body).toBe(200)
  const committed = committedResponse.json<SharedResult>()
  expect(committed.ok).toBe(true)
  if (!committed.ok) throw new Error('missing receipt')
  expect(committed.receipt?.revision).toBe(1)

  const snapshotResponse = await protocol(url, sessionId, { kind: 'snapshot' })
  expect(snapshotResponse.statusCode, snapshotResponse.body).toBe(200)
  const snapshot = snapshotResponse.json<SharedResult>()
  if (!snapshot.ok || !snapshot.snapshot) throw new Error('missing snapshot')
  const assets = (snapshot.snapshot.state as { libraryAssets: Array<{ entry: { id: string; blobId: string }; modelBytes: string }> }).libraryAssets
  expect(assets).toHaveLength(1)
  expect(assets[0]).toMatchObject({
    entry: { id: `model-${blobId}`, blobId },
    modelBytes: `blob:${blobId}`,
  })
  expect(JSON.stringify(snapshot.snapshot.state).length).toBeLessThan(100_000)

  const [row] = await app.db.select().from(scene3dScenes)
  expect(JSON.stringify(row?.stateJson).length).toBeLessThan(100_000)
  expect(row?.blobRefsJson.some((ref) => ref.blobId === blobId)).toBe(true)

  const movedLease = (await protocol(url, sessionId, {
    kind: 'acquire',
    base: 1,
    incarnation,
    intent: { kind: 'edit', edits: [{ uid: 'box', source: 'target | position(2, 0, 0)' }] },
  })).json<SharedResult>()
  if (!movedLease.ok || !movedLease.lease) throw new Error(`missing move lease: ${JSON.stringify(movedLease)}`)
  const moved = (await protocol(url, sessionId, {
    kind: 'commit',
    id: movedLease.lease.id,
    fence: movedLease.lease.fence,
    requestId: 'move-box-after-import',
  })).json<SharedResult>()
  expect(moved.ok && moved.receipt?.revision).toBe(2)

  await app.close()
  app = await openServer()
  const resumed = await openSession(url, LOCAL_USER_ID, sessionId)
  const reopened = (await protocol(url, resumed, { kind: 'snapshot' })).json<SharedResult>()
  expect(reopened.ok && reopened.snapshot?.state).toMatchObject({
    libraryAssets: [{ entry: { id: `model-${blobId}` }, modelBytes: `blob:${blobId}` }],
  })
  const undoneLease = (await protocol(url, resumed, {
    kind: 'acquire',
    base: 2,
    incarnation,
    intent: { kind: 'undo' },
  })).json<SharedResult>()
  if (!undoneLease.ok || !undoneLease.lease) throw new Error(`missing undo lease: ${JSON.stringify(undoneLease)}`)
  const undone = (await protocol(url, resumed, {
    kind: 'commit',
    id: undoneLease.lease.id,
    fence: undoneLease.lease.fence,
    requestId: 'undo-import-5',
  })).json<SharedResult>()
  expect(undone.ok && undone.receipt?.revision).toBe(3)
  const afterUndo = (await protocol(url, resumed, { kind: 'snapshot' })).json<SharedResult>()
  expect(afterUndo.ok && afterUndo.snapshot?.state).toMatchObject({
    libraryAssets: [{ entry: { id: `model-${blobId}` }, modelBytes: `blob:${blobId}` }],
  })

  await app.close()
  app = await openServer()
  const afterRestart = await openSession(url, LOCAL_USER_ID, resumed)
  const redoneLease = (await protocol(url, afterRestart, {
    kind: 'acquire',
    base: 3,
    incarnation,
    intent: { kind: 'redo' },
  })).json<SharedResult>()
  if (!redoneLease.ok || !redoneLease.lease) throw new Error('missing redo lease')
  const redone = (await protocol(url, afterRestart, {
    kind: 'commit',
    id: redoneLease.lease.id,
    fence: redoneLease.lease.fence,
    requestId: 'redo-import-5',
  })).json<SharedResult>()
  expect(redone.ok && redone.receipt?.revision).toBe(4)
  const afterRedo = (await protocol(url, afterRestart, { kind: 'snapshot' })).json<SharedResult>()
  expect(afterRedo.ok && afterRedo.snapshot?.state).toMatchObject({
    libraryAssets: [{ entry: { id: `model-${blobId}` }, modelBytes: `blob:${blobId}` }],
  })
})

test.each([20, 50])('protocol 4 accepts a valid %i MiB model without inline bytes', async (mib) => {
  const data = largeGlb(mib * 1024 * 1024)
  const blobId = await uploadChunked('w1', data)
  expect(blobId).toBe(sha256(data))
  const sessionId = await openSession(url)
  const edit = {
    uid: `model-${blobId}`,
    source: `target | import_asset("Large ${mib}", "static", 0, 3, 123)`,
    blobId,
  }
  const acquired = (await protocol(url, sessionId, {
    kind: 'acquire',
    base: 0,
    incarnation,
    intent: { kind: 'edit', edits: [edit] },
  })).json<SharedResult>()
  if (!acquired.ok || !acquired.lease) throw new Error('missing lease')
  const committed = (await protocol(url, sessionId, {
    kind: 'commit',
    id: acquired.lease.id,
    fence: acquired.lease.fence,
    requestId: `import-${mib}`,
  })).json<SharedResult>()
  expect(committed.ok).toBe(true)
  if (!committed.ok) throw new Error('missing receipt')

  await app.close()
  app = await openServer()
  const resumed = await openSession(url, LOCAL_USER_ID, sessionId)
  const snapshot = (await protocol(url, resumed, { kind: 'snapshot' })).json<SharedResult>()
  expect(snapshot.ok && snapshot.snapshot?.state).toMatchObject({
    libraryAssets: [{ entry: { id: `model-${blobId}` }, modelBytes: `blob:${blobId}` }],
  })
  expect(JSON.stringify(snapshot.ok && snapshot.snapshot?.state).length).toBeLessThan(100_000)
})

test('protocol 4 rejects external assets from another drama or without a server grant', async () => {
  const data = largeGlb(256 * 1024)
  const blobId = await uploadChunked('w1', data)
  const created = await app.inject({
    method: 'POST',
    url: '/api/dramas/w2/scenes3d',
    payload: { name: 'Other' },
  })
  expect(created.statusCode).toBe(201)
  const otherUrl = `/api/dramas/w2/scenes3d/${created.json().scene.id}`
  expect((await app.inject({
    method: 'PUT',
    url: otherUrl,
    payload: { name: 'Other', state: baseState, expectedRevision: 1 },
  })).statusCode).toBe(200)
  const activated = await app.inject({
    method: 'POST',
    url: `${otherUrl}/activate`,
    headers: { 'if-match': '"2"' },
    payload: {},
  })
  expect(activated.statusCode, activated.body).toBe(200)
  const sessionId = await openSession(otherUrl)
  const response = await protocol(otherUrl, sessionId, {
    kind: 'acquire',
    base: 0,
    incarnation: activated.json().incarnation,
    intent: {
      kind: 'edit',
      edits: [{ uid: `model-${blobId}`, source: 'target | import_asset("Other", "static", 0, 3, 1)', blobId }],
    },
  })
  expect(response.statusCode).toBe(403)

  const localSession = await openSession(url)
  const missing = await protocol(url, localSession, {
    kind: 'acquire',
    base: 0,
    incarnation,
    intent: {
      kind: 'edit',
      edits: [{ uid: `model-${'b'.repeat(64)}`, source: 'target | import_asset("Missing", "static", 0, 3, 1)', blobId: 'b'.repeat(64) }],
    },
  })
  expect(missing.statusCode).toBe(403)
})
