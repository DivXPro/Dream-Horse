import { createCanvas } from '@napi-rs/canvas'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAgentDelegationSigner } from '@dreamloom/agent-runtime/delegation'
import type { CameraAgentScope } from '@dreamloom/script-core'
import { and, eq, exists } from 'drizzle-orm'
import type { FastifyInstance, InjectOptions } from 'fastify'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import {
  dramaMembers,
  scene3dAuthorities,
  scene3dAuthorityVersions,
  scene3dCloneGroups,
  scene3dWriteOperations,
  scene3dPatchReceipts,
  scene3dScenes,
} from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { buildServer } from '../src/server.js'
import { publishStageScene } from '../src/stage/publishing.js'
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
const { privateKey } = generateKeyPairSync('ed25519')
const sign = createAgentDelegationSigner(privateKey)

let dir: string
let app: FastifyInstance
let activeTurns: Map<string, CameraAgentScope>

function openServer() {
  return buildServer({
    dbPath: join(dir, 'app.db'),
    principalProvider: {
      async resolve(request) {
        return { userId: String(request.headers['x-test-user'] ?? LOCAL_USER_ID), actorType: 'user', scopes: [] }
      },
    },
    assetStorage: createLocalObjectStorage(join(dir, 'assets')),
    remoteAgent: {
      origin: () => undefined,
      privateKey,
      isCameraTurnActive: (id, scope) => {
        const active = activeTurns.get(id)
        return !!active && active.dramaId === scope.dramaId && active.userId === scope.userId
          && active.sessionId === scope.sessionId
      },
    },
  })
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'stage-legacy-closure-'))
  activeTurns = new Map()
  app = await openServer()
  await registerTestDramas(app, ['w1', 'w2'])
})

afterEach(async () => {
  try {
    await app?.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

async function createLegacyScene() {
  const created = await app.inject({ method: 'POST', url: collection, payload: { name: 'Stage' } })
  expect(created.statusCode, created.body).toBe(201)
  const id = created.json().scene.id as string
  const url = `${collection}/${id}`
  const saved = await app.inject({
    method: 'PUT',
    url,
    payload: { name: 'Stage', state: baseState, expectedRevision: 1 },
  })
  expect(saved.statusCode, saved.body).toBe(200)
  return { id, url }
}

test('publishing rechecks membership at commit and cleans pending rows on denial', async () => {
  const { id } = await createLegacyScene()
  const { db } = app
  const member = and(eq(dramaMembers.dramaId, 'w1'), eq(dramaMembers.userId, LOCAL_USER_ID))
  const canWrite = exists(db.select().from(dramaMembers).where(and(member, eq(dramaMembers.role, 'owner'))))
  const before = await db.select().from(scene3dWriteOperations)
  await db.update(dramaMembers).set({ role: 'viewer' }).where(member)
  await expect(publishStageScene(db, 'w1', id, { userId: LOCAL_USER_ID, canWrite }))
    .rejects.toMatchObject({ statusCode: 403 })
  expect(await db.select().from(scene3dCloneGroups)).toEqual([])
  expect(await db.select().from(scene3dWriteOperations)).toEqual(before)
  expect(await db.select({ id: scene3dScenes.id }).from(scene3dScenes)).toEqual([{ id }])
})

async function activateScene(url: string) {
  const response = await app.inject({
    method: 'POST',
    url: `${url}/activate`,
    headers: { 'if-match': '"2"' },
    payload: {},
  })
  expect(response.statusCode, response.body).toBe(200)
  return response.json() as { revision: number; incarnation: string; authorityRevision: number }
}

async function snapshot(id: string) {
  const [row] = await app.db.select().from(scene3dScenes).where(eq(scene3dScenes.id, id))
  const versions = await app.db.select().from(scene3dAuthorityVersions)
    .where(eq(scene3dAuthorityVersions.sceneId, id))
  const receipts = await app.db.select().from(scene3dPatchReceipts)
    .where(eq(scene3dPatchReceipts.sceneId, id))
  const [authority] = await app.db.select().from(scene3dAuthorities)
    .where(eq(scene3dAuthorities.sceneId, id))
  return { row, versions, receipts, authority }
}

test('activation keeps every legacy scene write route closed without touching state, revision or authority history', async () => {
  const { id, url } = await createLegacyScene()
  const activation = await activateScene(url)
  expect(activation.revision).toBe(3)
  const before = await snapshot(id)
  expect(before.row).toMatchObject({ collaboration: true, revision: 3 })
  expect(before.row?.stateJson).toEqual(expect.objectContaining({ definitionVersion: '0.4.0' }))
  expect(before.versions).toHaveLength(1)
  expect(before.receipts).toHaveLength(0)

  const expectClosed = async (
    request: InjectOptions & { method: 'PUT' | 'PATCH' | 'POST' | 'DELETE'; url: string },
    status: number,
    code: string,
  ) => {
    const response = await app.inject(request)
    expect(response.statusCode, `${request.method} ${request.url}\n${response.body}`).toBe(status)
    expect(response.json().error.code).toBe(code)
    expect(await snapshot(id)).toEqual(before)
  }

  await expectClosed({
    method: 'PUT',
    url,
    payload: { name: 'Renamed', state: { changed: true }, expectedRevision: 3 },
  }, 409, 'COLLABORATION_ENABLED')
  await expectClosed({
    method: 'PATCH',
    url,
    headers: {
      'content-type': 'application/json-patch+json',
      'if-match': '"3"',
      'idempotency-key': 'legacy-audit-patch',
    },
    payload: JSON.stringify([{ op: 'replace', path: '', value: { changed: true } }]),
  }, 409, 'COLLABORATION_ENABLED')
  await expectClosed({
    method: 'POST',
    url: `${url}/moves`,
    headers: { 'if-match': '"3"', 'idempotency-key': 'legacy-audit-move' },
    payload: { sessionId: 'legacy-session', uid: 'box', position: [9, 0, 0] },
  }, 409, 'PROTOCOL_REQUIRED')
  await expectClosed({
    method: 'POST',
    url: `${url}/collaboration`,
    headers: { 'if-match': '"3"' },
    payload: { enabled: false },
  }, 409, 'PROTOCOL_REQUIRED')
  await expectClosed({ method: 'DELETE', url }, 409, 'COLLABORATION_ENABLED')
  expect((await snapshot(id)).row).toBeDefined()
})

test('cover updates stay metadata-only while publish, import and duplicate clone without mutating an activated scene', async () => {
  const { id, url } = await createLegacyScene()
  await activateScene(url)
  const before = await snapshot(id)
  const activeState = before.row?.stateJson
  expect(activeState).not.toBeNull()
  const image = createCanvas(640, 360).toBuffer('image/jpeg', 80)
  const jpeg = image.toString('base64')

  const cover = await app.inject({
    method: 'PUT',
    url: `${url}/cover`,
    payload: { jpeg, expectedRevision: 3, locked: false, previousLock: null },
  })
  expect(cover.statusCode, cover.body).toBe(200)
  const { coverVersion } = cover.json() as { coverVersion: string }
  const afterCover = await snapshot(id)
  expect(afterCover.row).toEqual({ ...before.row, coverVersion, coverLocked: false, coverJpeg: jpeg })
  expect(afterCover.versions).toEqual(before.versions)
  expect(afterCover.authority).toEqual(before.authority)

  const staleCover = await app.inject({
    method: 'PUT',
    url: `${url}/cover`,
    payload: { jpeg, expectedRevision: 2, locked: false, previousLock: null },
  })
  expect(staleCover.statusCode).toBe(409)
  expect(staleCover.json().error.code).toBe('COVER_CONFLICT')
  expect(await snapshot(id)).toEqual(afterCover)

  const duplicate = await app.inject({
    method: 'POST',
    url: `${url}/duplicate`,
    payload: { name: 'Copy' },
  })
  expect(duplicate.statusCode, duplicate.body).toBe(201)
  expect(duplicate.json()).toMatchObject({ protocol: 3, collaboration: false, canEdit: true })
  expect(duplicate.json().scene).toMatchObject({
    name: 'Copy', sourceSceneId: id, revision: 1, state: activeState, scope: 'drama',
  })
  const copyId = duplicate.json().scene.id as string
  expect(copyId).not.toBe(id)
  expect(await snapshot(id)).toEqual(afterCover)

  const studioCopy = await app.inject({
    method: 'POST', url: `${url}/duplicate`, payload: { name: 'Studio Copy', inheritProtocol: true },
  })
  expect(studioCopy.statusCode, studioCopy.body).toBe(201)
  expect(studioCopy.json()).toMatchObject({
    protocol: 4, collaboration: true, scene: { sourceSceneId: id, revision: 1, state: activeState },
  })
  const cloned = await snapshot(studioCopy.json().scene.id)
  expect(cloned.versions).toHaveLength(1)
  expect(cloned.versions[0]!.recordJson).toMatchObject({ revision: 0, audit: [], histories: {}, requests: {} })
  expect(cloned.versions[0]!.incarnation).not.toBe(afterCover.versions[0]!.incarnation)
  expect(await snapshot(id)).toEqual(afterCover)

  const published = await app.inject({ method: 'POST', url: `${url}/publish` })
  expect(published.statusCode, published.body).toBe(201)
  const globalId = published.json().scene.id as string
  expect(published.json()).toMatchObject({ protocol: 3, collaboration: false, canEdit: false })
  expect(published.json().scene).toMatchObject({ scope: 'global', state: activeState, revision: 1 })
  expect(await snapshot(id)).toEqual(afterCover)

  const imported = await app.inject({
    method: 'POST',
    url: '/api/dramas/w2/scenes3d/import',
    payload: { sourceSceneId: globalId },
  })
  expect(imported.statusCode, imported.body).toBe(201)
  const importedId = imported.json().scene.id as string
  expect(imported.json()).toMatchObject({ protocol: 3, collaboration: false, canEdit: true })
  expect(imported.json().scene).toMatchObject({ dramaId: 'w2', state: activeState, revision: 1 })
  const importUrl = '/api/dramas/w2/scenes3d/import'
  const invalid = await app.inject({
    method: 'POST', url: importUrl, payload: { sourceSceneId: globalId, protocol: 5 },
  })
  expect(invalid.statusCode).toBe(400)
  const studio = await app.inject({
    method: 'POST', url: importUrl, payload: { sourceSceneId: globalId, protocol: 4 },
  })
  expect(studio.statusCode, studio.body).toBe(201)
  expect(studio.json()).toMatchObject({
    protocol: 4, collaboration: true, canEdit: true,
    scene: { dramaId: 'w2', sourceSceneId: globalId, state: activeState, revision: 1 },
  })
  const studioId = studio.json().scene.id
  const initialized = await snapshot(studioId)
  expect(initialized.versions).toHaveLength(1)
  expect(initialized.versions[0]!.recordJson).toMatchObject({ revision: 0, audit: [], histories: {}, requests: {} })
  expect(initialized.versions[0]!.incarnation).not.toBe(afterCover.versions[0]!.incarnation)
  const legacyWrite = await app.inject({
    method: 'PUT', url: `/api/dramas/w2/scenes3d/${studioId}`,
    payload: { name: 'Legacy overwrite', state: activeState, expectedRevision: 1 },
  })
  expect(legacyWrite.statusCode).toBe(409)
  expect(await snapshot(studioId)).toEqual(initialized)
  expect(await snapshot(id)).toEqual(afterCover)

  const edited = await app.inject({
    method: 'PATCH',
    url: `/api/dramas/w2/scenes3d/${importedId}`,
    headers: {
      'content-type': 'application/json-patch+json',
      'if-match': '"1"',
      'idempotency-key': 'clone-edit-1',
    },
    payload: JSON.stringify([{ op: 'replace', path: '', value: { changed: true } }]),
  })
  expect(edited.statusCode, edited.body).toBe(204)
  const importedAfter = await snapshot(importedId)
  expect(importedAfter.row).toMatchObject({ stateJson: { changed: true }, revision: 2 })
  expect(await snapshot(id)).toEqual(afterCover)
  const publishedAfter = await snapshot(globalId)
  expect(publishedAfter.row).toMatchObject({ stateJson: activeState, revision: 1 })
  const copyAfter = await snapshot(copyId)
  expect(copyAfter.row).toMatchObject({ stateJson: activeState, revision: 1 })
})

test('delegated Agent tokens and viewers cannot mutate legacy or activated scenes through legacy routes', async () => {
  const legacy = await createLegacyScene()
  const activated = await createLegacyScene()
  await activateScene(activated.url)
  const sessions = new AgentSessionsStore(app.db)
  const { id: sessionId } = await sessions.create('w1', LOCAL_USER_ID)
  const scope: CameraAgentScope = { dramaId: 'w1', userId: LOCAL_USER_ID, sessionId }
  const turnId = randomUUID()
  activeTurns.set(turnId, scope)
  const grants = [
    {
      token: sign('app-api', { ...scope, scopes: ['drama:write'], cameraTurnId: turnId }),
      status: 403,
      code: 'AGENT_SCOPE_FORBIDDEN',
    },
    {
      token: sign('app-api', { ...scope, scopes: ['drama:write'], cameraTurnId: randomUUID() }),
      status: 403,
      code: 'AGENT_SCOPE_FORBIDDEN',
    },
    {
      token: sign('mcp-app-api', { ...scope, scopes: ['drama:write'] }),
      status: 403,
      code: 'AGENT_SCOPE_FORBIDDEN',
    },
    {
      token: sign('chat', { ...scope, scopes: ['drama:write'], cameraTurnId: turnId }),
      status: 401,
      code: 'INVALID_AGENT_DELEGATION',
    },
  ]
  const targets = [
    { id: legacy.id, revision: 2 },
    { id: activated.id, revision: 3 },
  ]
  const before = new Map<string, Awaited<ReturnType<typeof snapshot>>>()
  for (const target of targets) before.set(target.id, await snapshot(target.id))
  const sceneCount = (await app.db.select().from(scene3dScenes)).length
  const image = createCanvas(640, 360).toBuffer('image/jpeg', 80).toString('base64')
  const requests = (target: { id: string; revision: number }) => {
    const url = `${collection}/${target.id}`
    return [
      { method: 'PUT' as const, url, headers: {}, payload: { name: 'Agent', state: baseState, expectedRevision: target.revision } },
      {
        method: 'PATCH' as const,
        url,
        headers: {
          'content-type': 'application/json-patch+json',
          'if-match': `"${target.revision}"`,
          'idempotency-key': 'agent-legacy-patch',
        },
        payload: JSON.stringify([{ op: 'replace', path: '', value: baseState }]),
      },
      {
        method: 'POST' as const,
        url: `${url}/moves`,
        headers: { 'if-match': `"${target.revision}"`, 'idempotency-key': 'agent-legacy-move' },
        payload: { sessionId: 'agent', uid: 'box', position: [9, 0, 0] },
      },
      {
        method: 'POST' as const,
        url: `${url}/collaboration`,
        headers: { 'if-match': `"${target.revision}"` },
        payload: { enabled: false },
      },
      {
        method: 'PUT' as const,
        url: `${url}/cover`,
        headers: {},
        payload: { jpeg: image, expectedRevision: target.revision, locked: false, previousLock: null },
      },
      { method: 'DELETE' as const, url, headers: {} },
      { method: 'POST' as const, url: `${url}/publish`, headers: {} },
      {
        method: 'POST' as const,
        url: `${url}/delegations`,
        headers: {},
        payload: { operations: ['position'], resources: ['*'], maxEdits: 1, ttlMs: 60_000 },
      },
    ]
  }
  for (const target of targets) {
    for (const grant of grants) {
      for (const request of requests(target)) {
        const response = await app.inject({
          ...request,
          headers: { ...request.headers, 'x-dreamloom-agent-delegation': grant.token },
        })
        expect(response.statusCode, `${request.method} ${request.url}\n${response.body}`).toBe(grant.status)
        expect(response.json().error.code).toBe(grant.code)
        expect(await snapshot(target.id)).toEqual(before.get(target.id))
      }
    }
  }
  for (const grant of grants) {
    const imported = await app.inject({
      method: 'POST',
      url: `${collection}/import`,
      headers: { 'x-dreamloom-agent-delegation': grant.token },
      payload: { sourceSceneId: activated.id },
    })
    expect(imported.statusCode, imported.body).toBe(grant.status)
    expect(imported.json().error.code).toBe(grant.code)
  }
  expect((await app.db.select().from(scene3dScenes)).length).toBe(sceneCount)

  await app.db.insert(dramaMembers).values({ dramaId: 'w1', userId: 'viewer', role: 'viewer', createdAt: 1 })
  for (const target of targets) {
    const url = `${collection}/${target.id}`
    const read = await app.inject({ method: 'GET', url, headers: { 'x-test-user': 'viewer' } })
    expect(read.statusCode).toBe(200)
    expect(read.json()).toMatchObject({
      protocol: target.id === activated.id ? 4 : 3,
      canEdit: false,
    })
    for (const request of requests(target)) {
      if (request.method === 'DELETE') continue
      const response = await app.inject({
        ...request,
        headers: { ...request.headers, 'x-test-user': 'viewer' },
      })
      expect(response.statusCode, `${request.method} ${request.url}\n${response.body}`).toBe(403)
      expect(response.json().error.code).toBe('DRAMA_WRITE_FORBIDDEN')
      expect(await snapshot(target.id)).toEqual(before.get(target.id))
    }
    const removed = await app.inject({
      method: 'DELETE',
      url,
      headers: { 'x-test-user': 'viewer' },
    })
    expect(removed.statusCode).toBe(403)
    expect(removed.json().error.code).toBe('DRAMA_WRITE_FORBIDDEN')
    expect(await snapshot(target.id)).toEqual(before.get(target.id))
  }
})
