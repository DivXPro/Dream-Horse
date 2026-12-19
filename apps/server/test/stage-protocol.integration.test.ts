import { createRemoteStageSession, createRemoteStageTransport } from '@dreamloom/stage-runtime'
import { createOpenAILlmProvider } from '@dreamloom/agent-runtime/agent/llm/openai'
import { cameraEditorHeader, type CameraAgentCommand } from '@dreamloom/script-core/camera-agent'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sharedTargets, type SharedRequest, type SharedResult } from '@dreamerbird/workbench/collaboration'
import { eq } from 'drizzle-orm'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { dramaMembers, scene3dLibraryEntries } from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const position = { x: 0, y: 0, z: 0 }
const byObject = {
  Placements: { list: JSON.stringify([{ key: 'Box', position, primitive: 'box', uid: 'box' }]) },
  Box: { position },
}
const state = { definitionVersion: '0.4.0', revisionHistory: [], sheetsById: { Scene: { staticOverrides: { byObject } } } }
const name = 'Stage'
const collection = '/api/dramas/w1/scenes3d'
let dir: string
let app: FastifyInstance
let url: string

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
  dir = mkdtempSync(join(tmpdir(), 'stage-protocol-'))
  app = await openServer()
  await registerTestDramas(app, ['w1', 'w2'])
  const created = await app.inject({ method: 'POST', url: collection, payload: { name } })
  expect(created.statusCode).toBe(201)
  url = `${collection}/${created.json().scene.id}`
  const saved = await app.inject({ method: 'PUT', url, payload: { name, state, expectedRevision: 1 } })
  expect(saved.statusCode, saved.body).toBe(200)
})

afterEach(async () => {
  try {
    await app?.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

const read = async () => (await app.inject({ method: 'GET', url })).json()
const post = (path: string, payload = {}, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: `${url}/${path}`, headers, payload })
const match = (revision: number) => ({ 'if-match': `"${revision}"` })

test('the browser Agent can commit a protocol 4 edit and cannot enter protocol 3 sharing', async () => {
  const { scene: { id: sceneId } } = await read()
  const operation = { type: 'transformModel', objectId: 'model:box', transform: { position: { x: 2, y: 0, z: 0 } } }
  const input = { sceneId, expectedRevision: 0, operation }
  const model = Fastify()
  model.post<{ Body: { messages: { role: string }[] } }>('/v1/chat/completions', async (request, reply) => {
    const first = !request.body.messages.some(({ role }) => role === 'tool')
    const delta = first ? { role: 'assistant', tool_calls: [{
      index: 0, id: 'move-box', type: 'function',
      function: { name: 'edit_camera_studio_stage', arguments: JSON.stringify(input) },
    }] } : { role: 'assistant', content: 'Finished.' }
    const chunk = { id: 'stage-chat', choices: [{ index: 0, delta, finish_reason: first ? 'tool_calls' : 'stop' }] }
    return reply.type('text/event-stream').send(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`)
  })

  try {
    const address = await model.listen({ port: 0, host: '127.0.0.1' })
    const provider = createOpenAILlmProvider({ apiKey: 'test', baseUrl: `${address}/v1` })
    app.agentLlm = { defaultProvider: provider.id, providers: new Map([[provider.id, provider]]) }
    const stageAgentUrl = '/api/dramas/w1/stage-agent'
    const chatUrl = '/api/dramas/w1/agent'
    const origin = { host: 'dreamloom.example', origin: 'https://dreamloom.example' }
    let ready!: Promise<unknown[]>
    const socket = await app.injectWS(stageAgentUrl, { headers: origin }, { onInit(client) {
      ready = once(client, 'message')
    } })
    try {
      const { editorId } = JSON.parse(String((await ready)[0]))
      const headers = { ...origin, [cameraEditorHeader]: editorId }
      const sendEditor = (payload: object) => app.inject({ method: 'POST', url: stageAgentUrl, headers, payload })
      const chat = async (id: string) => {
        const created = await app.inject({ method: 'POST', url: `${chatUrl}/sessions`, payload: {} })
        expect(created.statusCode).toBe(200)
        const response = await app.inject({
          method: 'POST', url: `${chatUrl}/chat`, headers,
          payload: {
            sessionId: created.json().session.id,
            messages: [{ id, role: 'user', parts: [{ type: 'text', text: 'Move the box.' }] }],
          },
        })
        expect(response.statusCode).toBe(200)
        return response.body
      }
      expect((await post('collaboration', { enabled: true }, match(2))).statusCode).toBe(200)
      expect((await sendEditor({ type: 'scene', sceneId })).statusCode).toBe(204)
      const nextCommand = once(socket, 'message').then(([message]) => JSON.parse(String(message)) as {
        type: string; request: { id: number; dramaId: string; sceneId: string; turnId: string; command: CameraAgentCommand }
      })
      const blocked = await Promise.race([chat('legacy'), nextCommand.then(() => { throw new Error('Shared protocol 3 dispatched a command') })])
      expect(blocked).toContain('"code":"EDITOR_UNAVAILABLE"')
      expect(await read()).toMatchObject({ protocol: 3, collaboration: true, scene: { revision: 3, state } })

      expect((await post('collaboration', { enabled: false }, match(3))).statusCode).toBe(200)
      const activated = await post('activate', {}, match(4))
      expect(activated.statusCode, activated.body).toBe(200)
      expect((await sendEditor({ type: 'scene', sceneId })).statusCode).toBe(204)
      const edited = chat('authority')
      const dispatched = await Promise.race([nextCommand, edited.then((body) => { throw new Error(body) })])
      expect(dispatched).toMatchObject({ type: 'command', request: {
        dramaId: 'w1', sceneId, turnId: expect.any(String), command: { type: 'editStage', ...input },
      } })
      const grant = await post('delegations', { operations: ['position'], resources: ['*'], maxEdits: 1, ttlMs: 30_000 })
      expect(grant.statusCode, grant.body).toBe(200)
      const { sessionId, incarnation } = grant.json()
      const { lease } = await run(sessionId, move(incarnation))
      if (!lease) throw new Error('missing delegated lease')
      const { receipt } = await run(sessionId, { kind: 'commit', id: lease.id, fence: lease.fence, requestId: 'browser-move' })
      expect(receipt).toMatchObject({ revision: 1, result: 'COMMITTED', actor: { type: 'agent' }, from: LOCAL_USER_ID })
      const result = { type: 'editStage', sceneId, revision: receipt!.revision, operation }
      expect((await sendEditor({ id: dispatched.request.id, result })).statusCode).toBe(204)
      expect(await edited).toContain(`"output":${JSON.stringify(result)}`)
      expect(await read()).toMatchObject({ protocol: 4, collaboration: true, scene: { revision: 6, state: {
        sheetsById: { Scene: { staticOverrides: { byObject: { Box: { position: { x: 2, y: 0, z: 0 } } } } } },
      } } })
    } finally {
      socket.terminate()
    }
  } finally {
    await model.close()
  }
})

async function activate() {
  const response = await post('activate', {}, match(2))
  expect(response.statusCode, response.body).toBe(200)
  expect(response.json()).toMatchObject({ revision: 3, authorityRevision: 0, incarnation: expect.any(String) })
  return response.json().incarnation as string
}

async function session(userId = LOCAL_USER_ID, resume?: string) {
  const response = await post('sessions', resume ? { resume } : {}, { 'x-test-user': userId })
  expect(response.statusCode, response.body).toBe(200)
  expect(response.json().sessionId).toEqual(expect.any(String))
  expect(response.json().hostRevision).toEqual(expect.any(Number))
  return response.json().sessionId as string
}

function send(sessionId: string, request: SharedRequest, userId = LOCAL_USER_ID) {
  return post('protocol', { protocol: 4, request }, { 'x-scene-client': sessionId, 'x-test-user': userId })
}

async function run(sessionId: string, request: SharedRequest, userId = LOCAL_USER_ID) {
  const response = await send(sessionId, request, userId)
  expect(response.statusCode, response.body).toBe(200)
  const result = response.json<SharedResult>()
  if (!result.ok) throw new Error(response.body)
  return result
}

function move(incarnation: string): SharedRequest {
  return {
    kind: 'acquire', base: 0, incarnation,
    intent: { kind: 'edit', edits: [{ uid: 'box', source: 'target | position(2, 0, 0)' }] },
  }
}

test('preflight leaves the legacy scene untouched and activation closes legacy write paths', async () => {
  expect((await post('preflight')).json()).toMatchObject({ ok: true, revision: 2 })
  expect((await post('activate')).statusCode).toBe(428)
  expect((await post('activate', {}, match(1))).statusCode).toBe(412)
  expect(await read()).toMatchObject({ protocol: 3, collaboration: false, scene: { revision: 2, state } })
  await activate()
  expect((await post('collaboration', { enabled: false }, match(3))).json().error.code).toBe('PROTOCOL_REQUIRED')
  const headers = { ...match(3), 'idempotency-key': 'legacy' }
  const moved = await post('moves', { sessionId: 'old', uid: 'box', position: [9, 0, 0] }, headers)
  expect(moved.json().error.code).toBe('PROTOCOL_REQUIRED')
  const put = await app.inject({ method: 'PUT', url, payload: { name, state: null, expectedRevision: 3 } })
  expect(put.statusCode).toBe(409)
  const patch = await app.inject({
    method: 'PATCH', url, headers: { ...headers, 'content-type': 'application/json-patch+json' },
    payload: JSON.stringify([{ op: 'replace', path: '', value: {} }]),
  })
  expect(patch.statusCode).toBe(409)
  expect((await app.inject({ method: 'DELETE', url })).statusCode).toBe(409)
  expect(await read()).toMatchObject({ protocol: 4, collaboration: true, scene: { revision: 3 } })
})

test('protocol binds sessions to members, checks current role and rejects forged identity', async () => {
  const incarnation = await activate()
  await app.db.insert(dramaMembers).values({ dramaId: 'w1', userId: 'peer', role: 'editor', createdAt: 1 })
  const owner = await session()
  const peer = await session('peer')
  expect((await send(owner, { kind: 'snapshot' }, 'outsider')).statusCode).toBe(404)
  expect((await post('protocol', { sessionId: owner, actor: { id: 'peer' }, request: { kind: 'inspect' } })).statusCode).toBe(400)
  expect((await post('protocol', { sessionId: owner, request: { kind: 'inspect' } }, { 'x-scene-client': peer })).statusCode).toBe(400)
  const crossDrama = await app.inject({ method: 'POST', url: url.replace('/w1/', '/w2/') + '/sessions', payload: {} })
  expect(crossDrama.statusCode).toBe(404)
  expect((await send(owner, move(incarnation), 'peer')).statusCode).toBe(403)
  await app.db.update(dramaMembers).set({ role: 'viewer' }).where(eq(dramaMembers.userId, 'peer'))
  expect((await run(peer, { kind: 'inspect' }, 'peer')).status?.canEdit).toBe(false)
  const viewer = await session('peer')
  expect((await run(viewer, { kind: 'snapshot' }, 'peer')).snapshot?.revision).toBe(0)
  expect((await send(peer, move(incarnation), 'peer')).statusCode).toBe(403)
  expect((await post('rollback', {}, { ...match(3), 'x-test-user': 'peer' })).statusCode).toBe(403)
  await app.db.delete(dramaMembers).where(eq(dramaMembers.userId, 'peer'))
  expect((await send(viewer, { kind: 'snapshot' }, 'peer')).statusCode).toBe(404)
})

test('refreshes visible library entries without dropping existing leases or granting viewers edits', async () => {
  const incarnation = await activate()
  await app.db.insert(dramaMembers).values({ dramaId: 'w1', userId: 'viewer', role: 'viewer', createdAt: 1 })
  const owner = await session()
  const viewer = await session('viewer')
  const held = (await run(owner, move(incarnation))).lease!
  const place = (id: string, base = 0): SharedRequest => ({
    kind: 'acquire', base, incarnation,
    intent: { kind: 'edit', edits: [{ uid: 'new-model', source: `target | place_model("${id}",[0,0,0],name="Model")` }] },
  })
  const entry = (id: string, dramaId: string) => ({ id, dramaId, userId: 'u', kind: 'model' as const,
    name: 'Model', scope: 'drama' as const, entryJson: { id, kind: 'model', name: 'Model', rig: 'rig' }, createdAt: 1, updatedAt: 1 })
  await app.db.insert(scene3dLibraryEntries).values([entry('stageasset_visible', 'w1'), entry('stageasset_hidden', 'w2')])
  expect((await send(owner, place('stageasset_hidden'))).json()).toMatchObject({ ok: false })
  expect((await send(viewer, place('stageasset_visible'), 'viewer')).statusCode).toBe(403)
  const committed = await run(owner, { kind: 'commit', id: held.id, fence: held.fence, requestId: 'held-before-refresh' })
  expect(committed.receipt?.result).toBe('COMMITTED')
  const placed = await run(owner, place('stageasset_visible', 1))
  expect(placed.lease).toBeDefined()
})

test('commits through the SDK, recovers receipts after restart, restores a version and rolls back', async () => {
  const incarnation = await activate()
  const owner = await session()
  const { lease } = await run(owner, move(incarnation))
  if (!lease) throw new Error('missing lease')
  const commit = { kind: 'commit', id: lease.id, fence: lease.fence, requestId: 'move-box' } as const
  const { receipt } = await run(owner, commit)
  expect(receipt).toMatchObject({ revision: 1, result: 'COMMITTED', actor: { id: LOCAL_USER_ID, type: 'human' } })
  expect((await run(owner, commit)).receipt).toEqual(receipt)
  await app.close()
  app = await openServer()
  const resumed = await session(LOCAL_USER_ID, owner)
  expect((await run(resumed, { kind: 'receipt', requestId: commit.requestId })).receipt).toEqual(receipt)
  const { snapshot } = await run(resumed, { kind: 'snapshot' })
  expect(snapshot).toMatchObject({ incarnation, revision: 1 })
  expect(sharedTargets(snapshot?.state).find(target => target.uid === 'box')?.position).toEqual([2, 0, 0])
  expect(await read()).toMatchObject({ scene: { revision: 4, state: snapshot?.state } })
  const versions = await app.inject({ method: 'GET', url: `${url}/versions` })
  expect(versions.json().versions).toMatchObject([{ revision: 4, authorityRevision: 1 }, { revision: 3, authorityRevision: 0 }])
  const restored = await post('restore', { revision: 3 }, match(4))
  expect(restored.json()).toMatchObject({ revision: 5, authorityRevision: 0, incarnation: expect.any(String) })
  expect(restored.json().incarnation).not.toBe(incarnation)
  const fresh = await session()
  const original = await run(fresh, { kind: 'snapshot' })
  expect(sharedTargets(original.snapshot?.state).find(target => target.uid === 'box')?.position).toEqual([0, 0, 0])
  expect((await send(fresh, move(incarnation))).json()).toMatchObject({ ok: false })
  expect((await post('rollback', {}, match(4))).statusCode).toBe(412)
  expect((await post('rollback', {}, match(5))).statusCode).toBe(200)
  expect(await read()).toMatchObject({ protocol: 3, collaboration: false, scene: { revision: 6, state } })
  const legacy = await app.inject({ method: 'PUT', url, payload: { name, state: null, expectedRevision: 6 } })
  expect(legacy.statusCode).toBe(200)
})

test('a competing editor cannot take over a lease or resume its owner’s session', async () => {
  const incarnation = await activate()
  await app.db.insert(dramaMembers).values({ dramaId: 'w1', userId: 'peer', role: 'editor', createdAt: 1 })
  const owner = await session()
  const peer = await session('peer')
  const { lease } = await run(owner, move(incarnation))
  if (!lease) throw new Error('missing lease')
  expect((await send(peer, move(incarnation), 'peer')).json()).toMatchObject({ ok: false, code: 'LOCKED' })
  const commit = { kind: 'commit', id: lease.id, fence: lease.fence, requestId: 'contested' } as const
  expect((await send(peer, commit, 'peer')).json()).toMatchObject({ ok: false })
  expect((await run(owner, commit)).receipt?.revision).toBe(1)
  expect((await post('sessions', { resume: owner }, { 'x-test-user': 'peer' })).statusCode).toBe(403)
  expect((await run(peer, { kind: 'snapshot' }, 'peer')).snapshot?.revision).toBe(1)
})

test('members can inspect capabilities and asset health while only editors can issue grants', async () => {
  await activate()
  await app.db.insert(dramaMembers).values({ dramaId: 'w1', userId: 'reader', role: 'viewer', createdAt: 1 })
  const headers = { 'x-test-user': 'reader' }
  const injected = await app.principalDelegation.run({
    principal: { userId: LOCAL_USER_ID, actorType: 'user', scopes: [] }, sessionId: 'tool',
  }, async () => await post('sessions'))
  expect(injected.statusCode).toBe(403)
  const capabilities = await app.inject({ method: 'GET', url: `${url}/capabilities`, headers })
  expect(capabilities.json()).toMatchObject({ canEdit: false, revision: expect.any(Number) })
  const editor = await app.inject({ method: 'GET', url: `${url}/capabilities` })
  expect(editor.json()).toMatchObject({ canEdit: true, operations: expect.arrayContaining(['position']) })
  const health = await app.inject({ method: 'GET', url: `${url}/assets/health`, headers })
  expect(health.json()).toMatchObject({ revision: expect.any(Number), issues: [] })
  const grant = { operations: ['position'], resources: ['*'], maxEdits: 1, ttlMs: 60_000 }
  expect((await post('delegations', grant, headers)).statusCode).toBe(403)
  for (const invalid of [
    { operations: ['*'] }, { operations: ['constructor'] }, { ttlMs: 300_001 }, { maxEdits: 1025 },
    { resources: [] }, { resources: [' '] }, { from: 'reader' },
  ]) {
    expect((await post('delegations', { ...grant, ...invalid })).statusCode).toBe(400)
  }
})

test('delegated sessions enforce operation scope, issuer identity and revocation', async () => {
  const incarnation = await activate()
  await app.db.insert(dramaMembers).values({ dramaId: 'w1', userId: 'peer', role: 'editor', createdAt: 1 })
  const issued = await post('delegations', {
    operations: ['rotate'], resources: ['*'], maxEdits: 1, ttlMs: 60_000,
  })
  expect(issued.statusCode, issued.body).toBe(200)
  const { sessionId } = issued.json()
  expect((await post('sessions', { resume: sessionId })).statusCode).toBe(403)
  expect((await send(sessionId, move(incarnation))).json()).toMatchObject({ ok: false, code: 'DENIED' })
  expect((await send(sessionId, { kind: 'inspect' }, 'peer')).statusCode).toBe(403)
  const revoke = (userId: string) => app.inject({
    method: 'DELETE', url: `${url}/delegations/${sessionId}`, headers: { 'x-test-user': userId },
  })
  expect([403, 404]).toContain((await revoke('peer')).statusCode)
  expect((await run(sessionId, { kind: 'inspect' })).status?.access.grant?.operations).toEqual(['rotate'])
  expect((await revoke(LOCAL_USER_ID)).json()).toEqual({ revoked: true })
  expect((await send(sessionId, { kind: 'inspect' })).statusCode).toBe(403)
})

test('an expired grant cannot commit an acquired lease or be resumed as a human', async () => {
  const incarnation = await activate()
  const issued = await post('delegations', {
    operations: ['position'], resources: ['*'], maxEdits: 1, ttlMs: 60_000,
  })
  const { sessionId, expires } = issued.json()
  const { lease } = await run(sessionId, move(incarnation))
  if (!lease) throw new Error('missing delegated lease')
  const clock = vi.spyOn(Date, 'now').mockReturnValue(expires)
  try {
    const commit = { kind: 'commit', id: lease.id, fence: lease.fence, requestId: 'expired' } as const
    expect((await send(sessionId, commit)).statusCode).toBe(403)
    expect((await post('sessions', { resume: sessionId })).statusCode).toBe(403)
    expect((await read()).scene.revision).toBe(3)
  } finally {
    clock.mockRestore()
  }
})

test('a scoped commit records the delegated actor and its issuer without exposing a session credential', async () => {
  const incarnation = await activate()
  const grant = { operations: ['position'], resources: ['other'], maxEdits: 1, ttlMs: 60_000 }
  const restricted = (await post('delegations', grant)).json()
  expect((await send(restricted.sessionId, move(incarnation))).json()).toMatchObject({ ok: false, code: 'DENIED' })
  const { sessionId } = (await post('delegations', { ...grant, resources: ['*'] })).json()
  const { lease } = await run(sessionId, move(incarnation))
  if (!lease) throw new Error('missing delegated lease')
  const { receipt } = await run(sessionId, { kind: 'commit', id: lease.id, fence: lease.fence, requestId: 'authorized' })
  expect(receipt).toMatchObject({ actor: { type: 'agent' }, from: LOCAL_USER_ID, operations: ['position'] })
  expect(JSON.stringify(receipt)).not.toContain(sessionId)
  expect((await post('sessions', { resume: sessionId })).statusCode).toBe(403)
})

test('new Studio scenes start on protocol 4 and retain issuer undo after restart', async () => {
  const created = await app.inject({ method: 'POST', url: collection, payload: { name, protocol: 4 } })
  expect(created.statusCode, created.body).toBe(201)
  expect(created.json()).toMatchObject({ protocol: 4, collaboration: true, scene: { revision: 1 } })
  url = `${collection}/${created.json().scene.id}`
  const stale = await app.inject({ method: 'PUT', url, payload: { name, state, expectedRevision: 1 } })
  expect(stale.statusCode).toBe(409)
  const grant = await post('delegations', {
    operations: ['place_primitive'], resources: ['*'], maxEdits: 1, ttlMs: 60_000, history: 'issuer',
  })
  expect(grant.statusCode, grant.body).toBe(200)
  const { sessionId, incarnation } = grant.json()
  const { lease } = await run(sessionId, {
    kind: 'acquire', incarnation, base: 0,
    intent: { kind: 'edit', edits: [{ uid: 'cube', source: 'target | place_primitive("box", [0,0,0], name="Cube")' }] },
  })
  if (!lease) throw new Error('missing lease')
  const { receipt } = await run(sessionId, { kind: 'commit', requestId: 'create', id: lease.id, fence: lease.fence })
  expect(receipt).toMatchObject({ actor: { type: 'agent' }, issuerHistory: true, from: LOCAL_USER_ID })
  expect((await send(sessionId, { kind: 'acquire', incarnation, base: 1, intent: { kind: 'undo' } })).json())
    .toMatchObject({ ok: false, code: 'DENIED' })
  await app.close()
  app = await openServer()
  const human = await session()
  for (const kind of ['undo', 'redo'] as const) {
    const base = kind === 'undo' ? 1 : 2
    const { lease } = await run(human, { kind: 'acquire', incarnation, base, intent: { kind } })
    if (!lease) throw new Error('missing history lease')
    const result = await run(human, { kind: 'commit', requestId: kind, id: lease.id, fence: lease.fence })
    expect(result.receipt).toMatchObject({ linkedRevision: 1, actor: { type: 'human' } })
    const targets = sharedTargets((await read()).scene.state)
    expect(targets.some(target => target.uid === 'cube')).toBe(kind === 'redo')
  }
})

test('remote runtime joins, edits over HTTP and leaves a durable revision', async () => {
  await activate()
  const sessionId = await session()
  const origin = await app.listen({ port: 0, host: '127.0.0.1' })
  const remote = createRemoteStageSession({
    transport: createRemoteStageTransport({ url: origin + url + '/protocol', token: 'test', sessionId }),
    pollMs: 60_000,
  })
  try {
    expect(await remote.join()).toMatchObject({ ok: true })
    expect(remote.commands.describeEdits().length).toBeGreaterThan(0)
    expect(await remote.commands.submit([{ uid: 'box', operation: 'position', args: [2, 0, 0] }], 0))
      .toMatchObject({ ok: true })
    expect(await read()).toMatchObject({ scene: { revision: 4 } })
  } finally {
    await remote.close()
  }
  expect(remote.commands.describeEdits()).toEqual([])
})
