import { createRemoteStageSession, createRemoteStageTransport } from '@dreamloom/stage-runtime'
import {
  bindEdit,
  geometryId,
  sharedTargets,
  type SharedEdit,
  type SharedRequest,
  type SharedResult,
} from '@dreamerbird/workbench/collaboration'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { dramaMembers, scene3dScenes } from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const collection = '/api/dramas/w1/scenes3d'
const position = { x: 0, y: 0, z: 0 }
const baseState = {
  definitionVersion: '0.4.0',
  revisionHistory: [],
  sheetsById: {
    Scene: {
      staticOverrides: {
        byObject: {
          Placements: { list: JSON.stringify([{ key: 'Box', position, primitive: 'box', uid: 'box' }]) },
          Box: { position },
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
  dir = mkdtempSync(join(tmpdir(), 'stage-batch-'))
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
  vi.restoreAllMocks()
  try {
    await app?.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

async function openSession(userId = LOCAL_USER_ID, resume?: string) {
  const response = await app.inject({
    method: 'POST',
    url: `${url}/sessions`,
    headers: { 'x-test-user': userId },
    payload: resume ? { resume } : {},
  })
  expect(response.statusCode, response.body).toBe(200)
  return response.json().sessionId as string
}

function protocol(sessionId: string, request: SharedRequest, userId = LOCAL_USER_ID) {
  return app.inject({
    method: 'POST',
    url: `${url}/protocol`,
    headers: { 'x-scene-client': sessionId, 'x-test-user': userId },
    payload: { protocol: 4, request },
  })
}

function stagedProtocol(
  sessionId: string,
  request: SharedRequest,
  staged: string,
  userId = LOCAL_USER_ID,
) {
  return app.inject({
    method: 'POST',
    url: `${url}/protocol`,
    headers: { 'x-scene-client': sessionId, 'x-test-user': userId },
    payload: { protocol: 4, request: { ...request, staged } },
  })
}

function beginStage(
  sessionId: string,
  body: { id: string; totalEdits: number; totalChunks: number; digest: string },
  userId = LOCAL_USER_ID,
) {
  return app.inject({
    method: 'POST',
    url: `${url}/transactions`,
    headers: { 'x-scene-client': sessionId, 'x-test-user': userId },
    payload: body,
  })
}

function sendChunk(
  sessionId: string,
  id: string,
  index: number,
  body: { digest: string; edits: { uid: string; source: string; blobId?: string }[] },
  userId = LOCAL_USER_ID,
) {
  return app.inject({
    method: 'PUT',
    url: `${url}/transactions/${id}/chunks/${index}`,
    headers: { 'x-scene-client': sessionId, 'x-test-user': userId },
    payload: body,
  })
}

function stageApi(sessionId: string, id: string, userId = LOCAL_USER_ID) {
  return {
    status: () => app.inject({
      method: 'GET',
      url: `${url}/transactions/${id}`,
      headers: { 'x-scene-client': sessionId, 'x-test-user': userId },
    }),
    cancel: () => app.inject({
      method: 'DELETE',
      url: `${url}/transactions/${id}`,
      headers: { 'x-scene-client': sessionId, 'x-test-user': userId },
    }),
  }
}

function digestOf(edits: { uid: string; source: string; blobId?: string }[]) {
  const canonical = edits.map(({ uid, source, blobId }) =>
    blobId ? { uid, source, blobId } : { uid, source },
  )
  return geometryId(new TextEncoder().encode(JSON.stringify(canonical)))
}

function moveEdits(count: number): SharedEdit[] {
  return Array.from({ length: count }, (_, index) => ({
    uid: 'box',
    source: `target | position(${index + 1}, 0, 0)`,
  }))
}

async function boxPosition() {
  const [row] = await app.db.select().from(scene3dScenes)
  return sharedTargets(row?.stateJson).find(target => target.uid === 'box')?.position
}

async function sceneRevision() {
  const [row] = await app.db.select().from(scene3dScenes)
  return row?.revision
}

async function remoteClient(sessionId: string) {
  const origin = await app.listen({ port: 0, host: '127.0.0.1' })
  return createRemoteStageSession({
    transport: createRemoteStageTransport({
      url: origin + url + '/protocol',
      token: 'test',
      sessionId,
    }),
    pollMs: 60_000,
  })
}

async function issueDelegation(body: Record<string, unknown> = {}) {
  const issued = await app.inject({
    method: 'POST',
    url: `${url}/delegations`,
    payload: {
      operations: ['position'],
      resources: ['*'],
      maxEdits: 256,
      ttlMs: 60_000,
      ...body,
    },
  })
  expect(issued.statusCode, issued.body).toBe(200)
  return issued.json<{ sessionId: string; expires: number }>()
}

async function acquireLease(sessionId: string, request: SharedRequest) {
  const response = await protocol(sessionId, request)
  expect(response.statusCode, response.body).toBe(200)
  const result = response.json<SharedResult>()
  expect(result.ok).toBe(true)
  if (!result.ok || !result.lease) throw new Error('missing lease')
  return result.lease
}

test.each([65, 256, 1000])(
  'stages %i edits over chunked HTTP as one atomic revision with undo and redo',
  async (count) => {
    const sessionId = await openSession()
    const remote = await remoteClient(sessionId)
    try {
      expect(await remote.join()).toMatchObject({ ok: true })
      const submitted = await remote.client.submit(moveEdits(count), 0)
      expect(submitted.ok).toBe(true)
      if (!submitted.ok) throw new Error(submitted.code)
      expect(submitted.receipt).toMatchObject({ revision: 1, result: 'COMMITTED' })
      expect(submitted.receipt?.operations).toHaveLength(count)
      expect(await boxPosition()).toEqual([count, 0, 0])
      expect(await sceneRevision()).toBe(4)

      const undone = await remote.client.undo()
      expect(undone.ok).toBe(true)
      if (!undone.ok) throw new Error(undone.code)
      expect(undone.receipt?.revision).toBe(2)
      expect(await boxPosition()).toEqual([0, 0, 0])

      const redone = await remote.client.redo()
      expect(redone.ok).toBe(true)
      if (!redone.ok) throw new Error(redone.code)
      expect(redone.receipt?.revision).toBe(3)
      expect(await boxPosition()).toEqual([count, 0, 0])
      expect(await sceneRevision()).toBe(6)
    } finally {
      await remote.close()
    }
    await app.close()
    app = await openServer()
    const resumed = await openSession(LOCAL_USER_ID, sessionId)
    const snapshot = (await protocol(resumed, { kind: 'snapshot' })).json<SharedResult>()
    expect(snapshot.ok && snapshot.snapshot?.revision).toBe(3)
    expect(sharedTargets(snapshot.ok && snapshot.snapshot?.state).find(target => target.uid === 'box')?.position)
      .toEqual([count, 0, 0])
  },
)

test('a rejected final staged edit leaves no partial state and later batches still commit', async () => {
  const sessionId = await openSession()
  const remote = await remoteClient(sessionId)
  try {
    expect(await remote.join()).toMatchObject({ ok: true })
    const broken: SharedEdit[] = [
      ...moveEdits(64),
      { uid: 'missing', source: 'target | position(1, 0, 0)' },
    ]
    const failed = await remote.client.submit(broken, 0)
    expect(failed.ok).toBe(false)
    expect(await boxPosition()).toEqual([0, 0, 0])
    expect(await sceneRevision()).toBe(3)
    const recovered = await remote.client.submit(moveEdits(65), 0)
    expect(recovered.ok).toBe(true)
    if (!recovered.ok) throw new Error(recovered.code)
    expect(recovered.receipt?.revision).toBe(1)
    expect(await boxPosition()).toEqual([65, 0, 0])
  } finally {
    await remote.close()
  }
})

test('repeated batch preflights leave the scene unchanged and keep staging available', async () => {
  const remote = await remoteClient(await openSession())
  try {
    expect(await remote.join()).toMatchObject({ ok: true })
    const edits = moveEdits(65)
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(await remote.client.preflight(edits, 0)).toMatchObject({ ok: true })
    }
    expect(await boxPosition()).toEqual([0, 0, 0])
    expect(await sceneRevision()).toBe(3)
    expect(await remote.client.submit(edits, 0)).toMatchObject({ ok: true, receipt: { revision: 1 } })
    expect(await boxPosition()).toEqual([65, 0, 0])
  } finally {
    await remote.close()
  }
})

test('a batch touching more than 256 resources can be delegated and undone by its issuer', async () => {
  const origin = await app.listen({ port: 0, host: '127.0.0.1' })
  const connect = (sessionId: string) => createRemoteStageSession({
    transport: createRemoteStageTransport({ url: origin + url + '/protocol', token: 'test', sessionId }),
    pollMs: 60_000,
  })
  const uids = Array.from({ length: 129 }, (_, index) => `batch-box-${index}`)
  uids[0] = 'x'.repeat(250)
  const human = connect(await openSession())
  try {
    expect(await human.join()).toMatchObject({ ok: true })
    const created = await human.client.submit(uids.map((uid, index) => ({
      uid,
      source: `target | place_primitive("box", [0,0,0], name="BatchBox${index}")`,
    })), 0)
    expect(created).toMatchObject({ ok: true, receipt: { revision: 1 } })
    const edits = uids.map(uid => ({ uid, source: 'target | position(2, 0, 0)' }))
    const preflight = await human.client.preflight(edits, 1)
    expect(preflight).toMatchObject({ ok: true, scope: { exclusive: false } })
    if (!preflight.ok || !preflight.scope) throw new Error('missing preflight scope')
    const resources = [...preflight.scope.reads, ...preflight.scope.writes]
    expect(resources).toHaveLength(258)
    expect(resources).toContain(`transform:${uids[0]}`)
    const { sessionId } = await issueDelegation({ resources, maxEdits: edits.length, history: 'issuer' })
    const agent = connect(sessionId)
    try {
      expect(await agent.join()).toMatchObject({ ok: true })
      expect(await agent.client.submit(edits, 1)).toMatchObject({
        ok: true,
        receipt: { revision: 2, actor: { type: 'agent' }, from: LOCAL_USER_ID, issuerHistory: true },
      })
    } finally {
      await agent.close()
    }

    const targets = new Set(uids)
    function positions() {
      return human.targets().filter(target => targets.has(target.uid)).map(target => target.position)
    }
    await human.client.refresh()
    expect(positions()).toEqual(uids.map(() => [2, 0, 0]))
    expect(await human.client.undo()).toMatchObject({ ok: true, receipt: { revision: 3, linkedRevision: 2 } })
    expect(positions()).toEqual(uids.map(() => [0, 0, 0]))
    expect(await human.client.redo()).toMatchObject({ ok: true, receipt: { revision: 4, linkedRevision: 2 } })
    expect(positions()).toEqual(uids.map(() => [2, 0, 0]))
  } finally {
    await human.close()
  }
})

test('rejects mismatched chunk digests, incomplete manifests and replay races without side effects', async () => {
  const sessionId = await openSession()
  const edits = moveEdits(65)
  const id = 'stage-integrity-1'
  const began = await beginStage(sessionId, {
    id,
    totalEdits: 65,
    totalChunks: 2,
    digest: digestOf(edits),
  })
  expect(began.statusCode, began.body).toBe(200)
  const firstChunk = edits.slice(0, 64)
  const firstDigest = digestOf(firstChunk)
  const wrongDigest = 'a'.repeat(64)
  expect((await sendChunk(sessionId, id, 0, {
    digest: wrongDigest,
    edits: firstChunk,
  })).statusCode).toBe(422)
  const uploaded = await sendChunk(sessionId, id, 0, {
    digest: firstDigest,
    edits: firstChunk,
  })
  expect(uploaded.statusCode, uploaded.body).toBe(200)
  expect((await sendChunk(sessionId, id, 0, {
    digest: firstDigest,
    edits: firstChunk,
  })).statusCode).toBe(200)
  expect((await sendChunk(sessionId, id, 0, {
    digest: digestOf(edits.slice(1, 65)),
    edits: edits.slice(1, 65),
  })).statusCode).toBe(409)
  const tail = edits.slice(64)
  expect((await sendChunk(sessionId, id, 2, {
    digest: digestOf(tail),
    edits: tail,
  })).statusCode).toBe(422)

  const incomplete = await stagedProtocol(sessionId, {
    kind: 'acquire',
    base: 0,
    incarnation,
    intent: { kind: 'edit', edits: [] },
  }, id)
  expect(incomplete.statusCode, incomplete.body).toBe(409)
  const missingChunk = await beginStage(sessionId, {
    id: 'stage-incomplete-2',
    totalEdits: 65,
    totalChunks: 2,
    digest: digestOf(edits),
  })
  expect(missingChunk.statusCode).toBe(200)
  expect(await boxPosition()).toEqual([0, 0, 0])
  expect(await sceneRevision()).toBe(3)
})

test('rejects staged manifests whose source budget or edit count is exceeded', async () => {
  const sessionId = await openSession()
  const invalidBegin = [
    { id: 'stage-limit-0', totalEdits: 0, totalChunks: 1, digest: 'a'.repeat(64) },
    { id: 'stage-limit-1', totalEdits: 1025, totalChunks: 9, digest: 'a'.repeat(64) },
    { id: 'stage-limit-2', totalEdits: 10, totalChunks: 33, digest: 'a'.repeat(64) },
    { id: 'stage-limit-3', totalEdits: 1000, totalChunks: 1, digest: 'a'.repeat(64) },
    { id: 'stage-limit-4', totalEdits: 10, totalChunks: 1, digest: 'short' },
  ]
  for (const body of invalidBegin)
    expect((await beginStage(sessionId, body)).statusCode, body.id).toBeGreaterThanOrEqual(400)

  const id = 'stage-budget-1'
  expect((await beginStage(sessionId, {
    id,
    totalEdits: 9,
    totalChunks: 9,
    digest: 'a'.repeat(64),
  })).statusCode).toBe(200)
  const chunk = (size: number) => ({
    uid: 'box',
    source: 'a'.repeat(size),
  })
  for (let index = 0; index < 8; index++) {
    const edits = [chunk(1_000_000)]
    const uploaded = await sendChunk(sessionId, id, index, {
      digest: digestOf(edits),
      edits,
    })
    expect(uploaded.statusCode, uploaded.body).toBe(200)
  }
  const oversized = [chunk(500_000)]
  const rejected = await sendChunk(sessionId, id, 8, {
    digest: digestOf(oversized),
    edits: oversized,
  })
  expect(rejected.statusCode, rejected.body).toBe(422)

  const tooMany = 'stage-budget-2'
  expect((await beginStage(sessionId, {
    id: tooMany,
    totalEdits: 2,
    totalChunks: 2,
    digest: 'a'.repeat(64),
  })).statusCode).toBe(200)
  const pair = moveEdits(2)
  expect((await sendChunk(sessionId, tooMany, 0, {
    digest: digestOf(pair),
    edits: pair,
  })).statusCode).toBe(200)
  expect((await sendChunk(sessionId, tooMany, 1, {
    digest: digestOf(moveEdits(1)),
    edits: moveEdits(1),
  })).statusCode).toBe(422)
})

test('isolates staged transactions by session and role, and cleans up on cancel or expiry', async () => {
  await app.db.insert(dramaMembers).values([
    { dramaId: 'w1', userId: 'peer', role: 'editor', createdAt: 1 },
    { dramaId: 'w1', userId: 'reader', role: 'viewer', createdAt: 1 },
  ])
  const owner = await openSession()
  const peer = await openSession('peer')
  const reader = await openSession('reader')
  const edits = moveEdits(65)
  const id = 'stage-owned-1'
  const manifest = {
    id,
    totalEdits: 65,
    totalChunks: 2,
    digest: digestOf(edits),
  }
  expect((await beginStage(reader, manifest, 'reader')).statusCode).toBe(403)
  expect((await beginStage(owner, manifest)).statusCode).toBe(200)
  const first = edits.slice(0, 64)
  const second = edits.slice(64)
  expect((await sendChunk(owner, id, 0, {
    digest: digestOf(first),
    edits: first,
  })).statusCode).toBe(200)
  expect((await sendChunk(peer, id, 1, {
    digest: digestOf(second),
    edits: second,
  }, 'peer')).statusCode).toBe(404)
  expect((await stageApi(peer, id, 'peer').status()).statusCode).toBe(404)
  expect((await stageApi(peer, id, 'peer').cancel()).json()).toEqual({ cancelled: true })
  expect((await stageApi(owner, id).status()).statusCode).toBe(200)
  expect((await stageApi(owner, id).status()).json()).toMatchObject({
    received: [0],
    ready: false,
  })
  expect((await stageApi(owner, id).cancel()).statusCode).toBe(200)
  expect((await stageApi(owner, id).status()).statusCode).toBe(404)
  expect((await sendChunk(owner, id, 1, {
    digest: digestOf(second),
    edits: second,
  })).statusCode).toBe(404)

  const expiring = 'stage-expiring-1'
  expect((await beginStage(owner, {
    ...manifest,
    id: expiring,
  })).statusCode).toBe(200)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 60_000 + 1)
  try {
    expect((await stageApi(owner, expiring).status()).statusCode).toBe(404)
    expect((await sendChunk(owner, expiring, 0, {
      digest: digestOf(first),
      edits: first,
    })).statusCode).toBe(404)
  } finally {
    clock.mockRestore()
  }
})

test('can reuse a preflight stage for commit and replay it after a server restart', async () => {
  const sessionId = await openSession()
  const edit: SharedEdit = { uid: 'box', source: 'target | position(2, 0, 0)' }
  const id = 'stage-commit-replay'
  expect((await beginStage(sessionId, {
    id,
    totalEdits: 1,
    totalChunks: 1,
    digest: digestOf([edit]),
  })).statusCode).toBe(200)
  expect((await sendChunk(sessionId, id, 0, {
    digest: digestOf([edit]),
    edits: [edit],
  })).statusCode).toBe(200)
  const preview = await stagedProtocol(sessionId, {
    kind: 'preflight', base: 0, incarnation, intent: { kind: 'edit', edits: [] },
  }, id)
  expect(preview.statusCode, preview.body).toBe(200)
  expect(preview.json()).toMatchObject({ ok: true })
  const acquired = (await protocol(sessionId, {
    kind: 'acquire',
    base: 0,
    incarnation,
    intent: { kind: 'edit', edits: [edit] },
  })).json<SharedResult>()
  if (!acquired.ok || !acquired.lease) throw new Error('missing lease')
  const commit: SharedRequest = {
    kind: 'commit',
    id: acquired.lease.id,
    fence: acquired.lease.fence,
    requestId: 'staged-commit-replay-1',
    edits: [],
  }
  const first = await stagedProtocol(sessionId, commit, id)
  expect(first.statusCode, first.body).toBe(200)
  const receipt = first.json<SharedResult>()
  expect(receipt.ok && receipt.receipt).toMatchObject({ revision: 1, result: 'COMMITTED' })
  const repeated = await stagedProtocol(sessionId, commit, id)
  expect(repeated.statusCode, repeated.body).toBe(200)
  expect(repeated.json()).toEqual(first.json())
  expect((await protocol(sessionId, { kind: 'receipt', requestId: 'staged-commit-replay-1' })).json())
    .toEqual(first.json())
  expect(await boxPosition()).toEqual([2, 0, 0])

  await app.close()
  app = await openServer()
  const resumed = await openSession(LOCAL_USER_ID, sessionId)
  const afterRestart = await stagedProtocol(resumed, commit, id)
  expect(afterRestart.statusCode, afterRestart.body).toBe(200)
  expect(afterRestart.json()).toEqual(first.json())
  expect(await sceneRevision()).toBe(4)
})

test('enforces delegated operation scope, resource scope, edit budget and revocation on staged commits', async () => {
  const origin = await app.listen({ port: 0, host: '127.0.0.1' })
  const delegate = async (body: Record<string, unknown>) => {
    const issued = await app.inject({
      method: 'POST',
      url: `${url}/delegations`,
      payload: {
        operations: ['position'],
        resources: ['*'],
        maxEdits: 65,
        ttlMs: 60_000,
        ...body,
      },
    })
    expect(issued.statusCode, issued.body).toBe(200)
    return issued.json<{ sessionId: string; expires: number }>()
  }

  const allowed = await delegate({})
  const allowedRemote = createRemoteStageSession({
    transport: createRemoteStageTransport({
      url: origin + url + '/protocol',
      token: 'test',
      sessionId: allowed.sessionId,
    }),
    pollMs: 60_000,
  })
  try {
    expect(await allowedRemote.join()).toMatchObject({ ok: true })
    const committed = await allowedRemote.client.submit(moveEdits(65), 0)
    expect(committed.ok).toBe(true)
    if (!committed.ok) throw new Error(committed.code)
    expect(committed.receipt).toMatchObject({
      revision: 1,
      actor: { type: 'agent' },
      from: LOCAL_USER_ID,
    })
    expect(await boxPosition()).toEqual([65, 0, 0])
  } finally {
    await allowedRemote.close()
  }

  const narrowBudget = await delegate({ maxEdits: 64 })
  const budgetRemote = createRemoteStageSession({
    transport: createRemoteStageTransport({
      url: origin + url + '/protocol',
      token: 'test',
      sessionId: narrowBudget.sessionId,
    }),
    pollMs: 60_000,
  })
  try {
    expect(await budgetRemote.join()).toMatchObject({ ok: true })
    const denied = await budgetRemote.client.submit(moveEdits(65), 1)
    expect(denied).toMatchObject({ ok: false, code: 'DENIED' })
  } finally {
    await budgetRemote.close()
  }

  const narrowResource = await delegate({ resources: ['other'] })
  const resourceRemote = createRemoteStageSession({
    transport: createRemoteStageTransport({
      url: origin + url + '/protocol',
      token: 'test',
      sessionId: narrowResource.sessionId,
    }),
    pollMs: 60_000,
  })
  try {
    expect(await resourceRemote.join()).toMatchObject({ ok: true })
    const denied = await resourceRemote.client.submit(moveEdits(65), 1)
    expect(denied).toMatchObject({ ok: false, code: 'DENIED' })
  } finally {
    await resourceRemote.close()
  }

  const revocable = await delegate({})
  const revokedRemote = createRemoteStageSession({
    transport: createRemoteStageTransport({
      url: origin + url + '/protocol',
      token: 'test',
      sessionId: revocable.sessionId,
    }),
    pollMs: 60_000,
  })
  expect(await revokedRemote.join()).toMatchObject({ ok: true })
  const revoke = await app.inject({
    method: 'DELETE',
    url: `${url}/delegations/${revocable.sessionId}`,
  })
  expect(revoke.json()).toEqual({ revoked: true })
  try {
    const denied = await revokedRemote.client.submit(moveEdits(65), 1)
    expect(denied).toMatchObject({ ok: false, code: 'DENIED' })
  } finally {
    await revokedRemote.close()
  }
  expect(await boxPosition()).toEqual([65, 0, 0])
  expect(await sceneRevision()).toBe(4)
})

test('delegated agent session stages 256 edits as one atomic revision with undo and redo', async () => {
  const { sessionId } = await issueDelegation()
  const remote = await remoteClient(sessionId)
  try {
    expect(await remote.join()).toMatchObject({ ok: true })
    const submitted = await remote.client.submit(moveEdits(256), 0)
    expect(submitted.ok).toBe(true)
    if (!submitted.ok) throw new Error(submitted.code)
    expect(submitted.receipt).toMatchObject({
      revision: 1,
      result: 'COMMITTED',
      actor: { type: 'agent' },
      from: LOCAL_USER_ID,
    })
    expect(submitted.receipt?.operations).toHaveLength(256)
    expect(await boxPosition()).toEqual([256, 0, 0])
    expect(await sceneRevision()).toBe(4)

    const undone = await remote.client.undo()
    expect(undone.ok).toBe(true)
    if (!undone.ok) throw new Error(undone.code)
    expect(undone.receipt).toMatchObject({
      revision: 2,
      result: 'COMMITTED',
      actor: { type: 'agent' },
      from: LOCAL_USER_ID,
    })
    expect(await boxPosition()).toEqual([0, 0, 0])
    expect(await sceneRevision()).toBe(5)

    const redone = await remote.client.redo()
    expect(redone.ok).toBe(true)
    if (!redone.ok) throw new Error(redone.code)
    expect(redone.receipt).toMatchObject({
      revision: 3,
      result: 'COMMITTED',
      actor: { type: 'agent' },
      from: LOCAL_USER_ID,
    })
    expect(await boxPosition()).toEqual([256, 0, 0])
    expect(await sceneRevision()).toBe(6)
  } finally {
    await remote.close()
  }
  await app.close()
  app = await openServer()
  const resumed = await openSession()
  const snapshot = (await protocol(resumed, { kind: 'snapshot' })).json<SharedResult>()
  expect(snapshot.ok && snapshot.snapshot?.revision).toBe(3)
  expect(sharedTargets(snapshot.ok && snapshot.snapshot?.state).find(target => target.uid === 'box')?.position)
    .toEqual([256, 0, 0])
})

test('delegated staged transaction keeps ownership, commits atomically and replays receipts idempotently', async () => {
  const { sessionId } = await issueDelegation()
  const other = await issueDelegation()
  const edits = moveEdits(256)
  const id = 'agent-staged-256'
  expect((await beginStage(sessionId, {
    id,
    totalEdits: edits.length,
    totalChunks: 2,
    digest: digestOf(edits),
  })).statusCode).toBe(200)
  const first = edits.slice(0, 128)
  const second = edits.slice(128)
  expect((await sendChunk(sessionId, id, 0, {
    digest: digestOf(first),
    edits: first,
  })).statusCode).toBe(200)
  expect((await stageApi(other.sessionId, id).status()).statusCode).toBe(404)
  expect((await sendChunk(other.sessionId, id, 1, {
    digest: digestOf(second),
    edits: second,
  })).statusCode).toBe(404)
  expect((await sendChunk(sessionId, id, 1, {
    digest: digestOf(second),
    edits: second,
  })).statusCode).toBe(200)

  const staged = await stageApi(sessionId, id).status()
  expect(staged.statusCode, staged.body).toBe(200)
  expect(staged.json()).toMatchObject({
    totalEdits: 256,
    totalChunks: 2,
    received: [0, 1],
    ready: true,
  })
  const acquired = (await stagedProtocol(sessionId, {
    kind: 'acquire',
    base: 0,
    incarnation,
    intent: { kind: 'edit', edits: [] },
  }, id)).json<SharedResult>()
  expect(acquired.ok).toBe(true)
  if (!acquired.ok || !acquired.lease) throw new Error('missing delegated lease')

  const commit: SharedRequest = {
    kind: 'commit',
    id: acquired.lease.id,
    fence: acquired.lease.fence,
    requestId: 'agent-delegated-staged-256',
  }
  const committed = await protocol(sessionId, commit)
  expect(committed.statusCode, committed.body).toBe(200)
  const receipt = committed.json<SharedResult>()
  expect(receipt.ok).toBe(true)
  if (!receipt.ok) throw new Error(receipt.code)
  expect(receipt.receipt).toMatchObject({
    revision: 1,
    result: 'COMMITTED',
    actor: { type: 'agent' },
    from: LOCAL_USER_ID,
  })
  expect(receipt.receipt?.operations).toHaveLength(256)
  expect(await boxPosition()).toEqual([256, 0, 0])
  expect(await sceneRevision()).toBe(4)

  const replayed = await protocol(sessionId, commit)
  expect(replayed.statusCode, replayed.body).toBe(200)
  expect(replayed.json()).toEqual(committed.json())
  expect((await protocol(sessionId, {
    kind: 'receipt',
    requestId: commit.requestId,
  })).json()).toEqual(committed.json())
  expect(await boxPosition()).toEqual([256, 0, 0])
  expect(await sceneRevision()).toBe(4)
})

test('delegated commits reject leases from other sessions, wrong fences and out-of-scope batch edits', async () => {
  const owner = await issueDelegation()
  const intruder = await issueDelegation()
  const lease = await acquireLease(owner.sessionId, {
    kind: 'acquire',
    base: 0,
    incarnation,
    intent: { kind: 'edit', edits: [{ uid: 'box', source: 'target | position(1, 0, 0)' }] },
  })
  const hijack: SharedRequest = {
    kind: 'commit',
    id: lease.id,
    fence: lease.fence,
    requestId: 'agent-hijack',
  }
  expect((await protocol(intruder.sessionId, hijack)).json()).toMatchObject({ ok: false, code: 'DENIED' })
  const wrongFence = await protocol(owner.sessionId, {
    kind: 'commit',
    id: lease.id,
    fence: lease.fence + 1000,
    requestId: 'agent-wrong-fence',
  })
  expect(wrongFence.statusCode, wrongFence.body).toBe(200)
  expect(wrongFence.json()).toMatchObject({ ok: false, code: 'EXPIRED' })
  expect(await boxPosition()).toEqual([0, 0, 0])
  expect(await sceneRevision()).toBe(3)

  const committed = await protocol(owner.sessionId, {
    kind: 'commit',
    id: lease.id,
    fence: lease.fence,
    requestId: 'agent-lease-owner',
  })
  expect(committed.statusCode, committed.body).toBe(200)
  expect(committed.json<SharedResult>()).toMatchObject({
    ok: true,
    receipt: { revision: 1, actor: { type: 'agent' }, from: LOCAL_USER_ID },
  })
  expect(await boxPosition()).toEqual([1, 0, 0])
  expect(await sceneRevision()).toBe(4)

  const denied = async (sessionId: string, edits: number, base = 1) => {
    const response = await protocol(sessionId, {
      kind: 'acquire',
      base,
      incarnation,
      intent: { kind: 'edit', edits: moveEdits(edits) },
    })
    expect(response.statusCode, response.body).toBe(200)
    expect(response.json()).toMatchObject({ ok: false, code: 'DENIED' })
  }
  const wrongOperation = await issueDelegation({ operations: ['rotate'] })
  await denied(wrongOperation.sessionId, 256)
  const wrongResource = await issueDelegation({ resources: ['other'] })
  await denied(wrongResource.sessionId, 100)
  const narrowBudget = await issueDelegation({ maxEdits: 128 })
  await denied(narrowBudget.sessionId, 256)
  expect(await boxPosition()).toEqual([1, 0, 0])
  expect(await sceneRevision()).toBe(4)
})

test('restricts destructive delegations to the confirmed scene, asset and revision', async () => {
  const sceneId = url.split('/').at(-1)!
  const target = 'model-' + 'a'.repeat(64)
  const confirmation = { sceneId, target, base: 0 }
  const delegate = (fields: object, user = LOCAL_USER_ID) => app.inject({
    method: 'POST', url: url + '/delegations', headers: { 'x-test-user': user },
    payload: { operations: ['delete_asset'], resources: ['*'], maxEdits: 1, ttlMs: 30_000, ...fields },
  })
  await app.db.insert(dramaMembers).values({ dramaId: 'w1', userId: 'reader', role: 'viewer', createdAt: 1 })
  expect((await delegate({ confirmation }, 'reader')).statusCode).toBe(403)
  expect((await delegate({})).statusCode).toBe(400)
  expect((await delegate({ confirmation, maxEdits: 2 })).statusCode).toBe(400)
  expect((await delegate({ confirmation, operations: ['forget_scene'] })).statusCode).toBe(400)
  expect((await delegate({ confirmation: { ...confirmation, sceneId: 'other' } })).statusCode).toBe(400)
  expect((await delegate({ confirmation: { ...confirmation, base: 1 } })).statusCode).toBe(409)
  const grant = await delegate({ confirmation })
  expect(grant.statusCode, grant.body).toBe(200)
  const other = bindEdit('model-' + 'b'.repeat(64), { operation: 'delete_asset', args: [] })
  const sessionId = grant.json().sessionId
  for (const kind of ['acquire', 'preflight'] as const) {
    const denied = await protocol(sessionId, { kind, incarnation, base: 0, intent: { kind: 'edit', edits: [other] } })
    expect(denied.statusCode).toBe(403)
  }
  const swapped = await protocol(sessionId, { kind: 'commit', id: 'other', fence: 1, requestId: 'substitute', edits: [other] })
  expect(swapped.statusCode).toBe(403)
})
