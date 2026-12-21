import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { expect, onTestFinished, test, vi } from 'vitest'
import {
  AGENT_DELEGATION_HEADER,
  createAgentDelegationSigner,
  createAgentDelegationVerifier,
} from '@dreamloom/agent-runtime/delegation'
import type { CameraAgentScope } from '@dreamloom/script-core'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { dramaMembers } from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const DRAMA = 'camera-drama'
const OTHER_DRAMA = 'other-drama'
const HOST = '127.0.0.1:12345'
const WINDOW_TOKEN = 'test-window-token'
const scenesUrl = `/api/dramas/${DRAMA}/scenes3d`
const assetsUrl = `/api/dramas/${DRAMA}/assets`
const exportUrl = `/api/dramas/${DRAMA}/agent/camera-exports?sceneId=stage&rollId=roll&episodeId=episode&scriptSceneId=scene&kind=video`
const windowHeaders = { host: HOST, 'x-dreamloom-local-token': WINDOW_TOKEN }
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const sign = createAgentDelegationSigner(privateKey)
const verify = createAgentDelegationVerifier(publicKey)

function delegatedHeaders(grant: string) {
  return { host: HOST, [AGENT_DELEGATION_HEADER]: grant }
}

async function cameraApp({ localGuard = true, cameraStudio = true, trackTurns = true } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'dreamloom-test-camera-delegation-'))
  let app: FastifyInstance | undefined
  onTestFinished(async () => {
    try {
      await app?.close()
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  const activeTurns = new Map<string, CameraAgentScope>()
  const isCameraTurnActive = vi.fn((turnId: string, scope: CameraAgentScope) => {
    const active = activeTurns.get(turnId)
    return active?.dramaId === scope.dramaId && active.userId === scope.userId && active.sessionId === scope.sessionId
  })
  app = await buildServer({
    dbPath: ':memory:',
    assetStorage: createLocalObjectStorage(directory),
    appRuntime: localGuard ? 'desktop' : 'web',
    ...(localGuard ? { localApiToken: WINDOW_TOKEN } : {}),
    ...(cameraStudio ? { cameraStudio: () => async () => { throw new Error('Unexpected Camera Studio IPC call') } } : {}),
    remoteAgent: { origin: () => undefined, privateKey, ...(trackTurns ? { isCameraTurnActive } : {}) },
  })
  await registerTestDramas(app, [DRAMA, OTHER_DRAMA])
  const sessions = new AgentSessionsStore(app.db)
  const { id: sessionId } = await sessions.create(DRAMA, LOCAL_USER_ID)
  const scope = { dramaId: DRAMA, userId: LOCAL_USER_ID, sessionId }
  const cameraTurnId = randomUUID()
  activeTurns.set(cameraTurnId, scope)
  const turnScope = { ...scope, cameraTurnId }
  const headers = delegatedHeaders(sign('app-api', turnScope))
  return { app, sessions, scope, turnScope, headers, activeTurns, isCameraTurnActive }
}

const cameraRequests = [
  { method: 'POST', url: scenesUrl, payload: { name: 'Empty set' } },
  { method: 'GET', url: scenesUrl },
  { method: 'POST', url: `${scenesUrl}/stage/duplicate`, payload: { name: 'Copy' } },
  { method: 'POST', url: `${scenesUrl}/stage/catalog`, payload: { action: 'delete', expectedName: 'Set A', expectedRevision: 1 } },
  { method: 'POST', url: exportUrl },
] as const

async function expectCameraRoutesDenied(
  app: FastifyInstance,
  headers: Record<string, string>,
  statusCode = 403,
  code = 'AGENT_SCOPE_FORBIDDEN',
) {
  for (const request of cameraRequests) {
    const denied = await app.inject({ ...request, headers })
    expect(denied.statusCode, request.url).toBe(statusCode)
    expect(denied.json().error.code, request.url).toBe(code)
  }
}

test.each(['chat', 'app-api'] as const)('verifies the Camera Studio turn ID in a signed %s grant', (purpose) => {
  const scope = { dramaId: DRAMA, userId: LOCAL_USER_ID, sessionId: 'session', cameraTurnId: randomUUID() }
  const grant = sign(purpose, scope)
  expect(verify(grant, purpose)).toMatchObject(scope)
  const [payload = '', signature] = grant.split('.')
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  const changedPayload = Buffer.from(JSON.stringify({ ...claims, cameraTurnId: randomUUID() })).toString('base64url')
  expect(verify(`${changedPayload}.${signature}`, purpose)).toBeNull()
})

test.each(['', 'invalid-turn', 42, null])('rejects a signed grant with invalid Camera Studio turn ID %j', (cameraTurnId) => {
  const scope = { dramaId: DRAMA, userId: LOCAL_USER_ID, sessionId: 'session', cameraTurnId: cameraTurnId as string }
  for (const purpose of ['chat', 'app-api'] as const) {
    expect(verify(sign(purpose, scope), purpose)).toBeNull()
  }
})

test.each(['title', 'providers', 'mcp-client', 'mcp', 'mcp-app-api'] as const)(
  'rejects a Camera Studio turn ID on a %s grant',
  (purpose) => {
    const scope = { dramaId: DRAMA, userId: LOCAL_USER_ID, sessionId: 'session', cameraTurnId: randomUUID() }
    expect(verify(sign(purpose, scope), purpose)).toBeNull()
  },
)

test('lists scenes for an active desktop Camera Studio turn', async () => {
  const { app, headers, scope, turnScope, isCameraTurnActive } = await cameraApp()
  const created = await app.inject({ method: 'POST', url: scenesUrl, headers: windowHeaders, payload: { name: 'Set A' } })
  expect(created.statusCode).toBe(201)
  const result = await app.inject({ url: scenesUrl, headers })
  expect(result.statusCode).toBe(200)
  expect(result.json()).toMatchObject({ scenes: [{ id: created.json().scene.id, name: 'Set A' }] })
  expect(isCameraTurnActive).toHaveBeenCalledExactlyOnceWith(turnScope.cameraTurnId, scope)
})

test('creates an empty scene only while the camera turn is active', async () => {
  const { app, headers, activeTurns, turnScope } = await cameraApp()
  const create = () => app.inject({ method: 'POST', url: scenesUrl, headers, payload: { name: 'Empty set' } })
  const created = await create()
  expect(created.statusCode).toBe(201)
  expect(created.json().scene).toMatchObject({ name: 'Empty set', dramaId: DRAMA, revision: 1, state: null })
  activeTurns.delete(turnScope.cameraTurnId)
  expect((await create()).statusCode).toBe(403)
  expect((await app.inject({ url: scenesUrl, headers: windowHeaders })).json().scenes).toHaveLength(1)
})

test('allows an active camera turn to duplicate a scene only inside its drama', async () => {
  const { app, headers, activeTurns, turnScope } = await cameraApp()
  const createScene = async (url: string) => (await app.inject({
    method: 'POST', url, headers: windowHeaders, payload: { name: 'Set A' },
  })).json().scene.id as string
  const sourceId = await createScene(scenesUrl)
  const otherId = await createScene(`/api/dramas/${OTHER_DRAMA}/scenes3d`)
  const duplicate = (id: string) => app.inject({
    method: 'POST', url: `${scenesUrl}/${id}/duplicate`, headers, payload: { name: 'Rainy set' },
  })
  const copied = await duplicate(sourceId)
  expect(copied.statusCode).toBe(201)
  expect(copied.json().scene).toMatchObject({ name: 'Rainy set', sourceSceneId: sourceId, dramaId: DRAMA })
  expect((await duplicate(otherId)).statusCode).toBe(404)
  activeTurns.delete(turnScope.cameraTurnId)
  expect((await duplicate(sourceId)).statusCode).toBe(403)
})

test('revokes Camera Studio access when the turn ends and keeps ordinary delegated reads', async () => {
  const { app, headers, activeTurns, turnScope, isCameraTurnActive } = await cameraApp()
  expect((await app.inject({ url: scenesUrl, headers })).statusCode).toBe(200)
  activeTurns.delete(turnScope.cameraTurnId)
  await expectCameraRoutesDenied(app, headers)

  isCameraTurnActive.mockClear()
  expect((await app.inject({ url: `/api/dramas/${DRAMA}/characters`, headers })).statusCode).toBe(200)
  expect(isCameraTurnActive).not.toHaveBeenCalled()
})

test('rejects an active turn paired with a different drama, user, or session', async () => {
  const { app, sessions, turnScope } = await cameraApp()
  const anotherUser = 'camera-editor'
  await app.db.insert(dramaMembers).values({ dramaId: DRAMA, userId: anotherUser, role: 'editor', createdAt: 1 })
  const otherDramaSession = await sessions.create(OTHER_DRAMA, LOCAL_USER_ID)
  const otherUserSession = await sessions.create(DRAMA, anotherUser)
  const otherSession = await sessions.create(DRAMA, LOCAL_USER_ID)
  for (const scope of [
    { ...turnScope, dramaId: OTHER_DRAMA, sessionId: otherDramaSession.id },
    { ...turnScope, userId: anotherUser, sessionId: otherUserSession.id },
    { ...turnScope, sessionId: otherSession.id },
    { ...turnScope, cameraTurnId: randomUUID() },
  ]) {
    const url = `/api/dramas/${scope.dramaId}/scenes3d`
    const denied = await app.inject({ url, headers: delegatedHeaders(sign('app-api', scope)) })
    expect(denied.statusCode, JSON.stringify(scope)).toBe(403)
    expect(denied.json().error.code).toBe('AGENT_SCOPE_FORBIDDEN')
  }
})

test('checks route, method, and asset type before consulting the active turn', async () => {
  const { app, headers, isCameraTurnActive } = await cameraApp()
  const requests = [
    { method: 'GET', url: `/api/dramas/${OTHER_DRAMA}/scenes3d` },
    { method: 'GET', url: `${scenesUrl}/scene-1` },
    { method: 'GET', url: '/api/scenes3d/scene-1' },
    { method: 'POST', url: `/api/dramas/${OTHER_DRAMA}/scenes3d` },
    { method: 'HEAD', url: scenesUrl },
    { method: 'GET', url: `${assetsUrl}/asset-1` },
    { method: 'DELETE', url: `${assetsUrl}/asset-1` },
    { method: 'POST', url: assetsUrl },
    { method: 'POST', url: `${assetsUrl}?type=production_image` },
    { method: 'POST', url: `${assetsUrl}?type=production_video` },
    { method: 'POST', url: `${assetsUrl}?type=character_avatar` },
    { method: 'POST', url: `${assetsUrl}?type=production_style_reference` },
    { method: 'POST', url: `${assetsUrl}?type=production_image&type=production_video` },
  ] as const
  for (const request of requests) {
    const denied = await app.inject({ ...request, headers })
    expect(denied.statusCode, `${request.method} ${request.url}`).toBe(403)
  }
  expect(isCameraTurnActive).not.toHaveBeenCalled()
})

test('rechecks membership, write role, and session for an active Camera Studio turn', async () => {
  const { app, sessions, scope, headers } = await cameraApp()
  const member = eq(dramaMembers.dramaId, DRAMA)
  await app.db.update(dramaMembers).set({ role: 'viewer' }).where(member)
  expect((await app.inject({ url: scenesUrl, headers })).statusCode).toBe(200)
  const change = await app.inject({
    method: 'POST', url: `${scenesUrl}/stage/catalog`, headers,
    payload: { action: 'delete', expectedName: 'Dock', expectedRevision: 1 },
  })
  expect(change.statusCode).toBe(403)
  expect(change.json().error.code).toBe('DRAMA_WRITE_FORBIDDEN')
  const upload = await app.inject({ method: 'POST', url: exportUrl, headers })
  expect(upload.statusCode).toBe(403)
  expect(upload.json().error.code).toBe('DRAMA_WRITE_FORBIDDEN')

  await sessions.remove(DRAMA, LOCAL_USER_ID, scope.sessionId)
  const deletedSession = await app.inject({ url: scenesUrl, headers })
  expect(deletedSession.statusCode).toBe(404)
  expect(deletedSession.json().error.code).toBe('SESSION_NOT_FOUND')

  await app.db.delete(dramaMembers).where(member)
  const removedMember = await app.inject({ url: scenesUrl, headers })
  expect(removedMember.statusCode).toBe(404)
  expect(removedMember.json().error.code).toBe('DRAMA_NOT_FOUND')
})

test('requires drama membership for a delegated global scene list', async () => {
  const { app, sessions, activeTurns, turnScope } = await cameraApp()
  await registerTestDramas(app, ['global'])
  const { id: sessionId } = await sessions.create('global', LOCAL_USER_ID)
  const scope = { ...turnScope, dramaId: 'global', sessionId }
  activeTurns.set(scope.cameraTurnId, scope)
  await app.db.delete(dramaMembers).where(eq(dramaMembers.dramaId, 'global'))

  const url = '/api/dramas/global/scenes3d'
  expect((await app.inject({ url, headers: windowHeaders })).statusCode).toBe(200)
  const denied = await app.inject({ url, headers: delegatedHeaders(sign('app-api', scope)) })
  expect(denied.statusCode).toBe(404)
  expect(denied.json().error.code).toBe('DRAMA_NOT_FOUND')
})

test('requires a valid desktop app-api grant even when a window token is sent', async () => {
  const { app, headers, scope, turnScope } = await cameraApp()
  const nonLoopback = await app.inject({ url: scenesUrl, headers: { ...headers, host: 'localhost:12345' } })
  expect(nonLoopback.statusCode).toBe(401)
  const expired = sign('app-api', turnScope, Date.now() - 16 * 60_000)
  const invalid = sign('app-api', { ...turnScope, cameraTurnId: 'invalid-turn' })
  for (const grant of [expired, invalid, sign('chat', turnScope), sign('mcp-app-api', scope)]) {
    const denied = await app.inject({ url: scenesUrl, headers: { ...delegatedHeaders(grant), ...windowHeaders } })
    expect(denied.statusCode).toBe(401)
    expect(denied.json().error.code).toBe('UNAUTHORIZED_LOCAL_ACCESS')
  }
  expect((await app.inject({ url: scenesUrl, headers: windowHeaders })).statusCode).toBe(200)
})

test('keeps ordinary desktop app-api grants outside Camera Studio routes', async () => {
  const { app, scope, isCameraTurnActive } = await cameraApp()
  await expectCameraRoutesDenied(app, delegatedHeaders(sign('app-api', scope)))
  expect(isCameraTurnActive).not.toHaveBeenCalled()
})

test.each([
  ['the local desktop guard', { localGuard: false }],
  ['Camera Studio', { cameraStudio: false }],
  ['an active-turn checker', { trackTurns: false }],
] as const)('keeps Camera Studio routes closed without %s', async (_label, options) => {
  const { app, headers, isCameraTurnActive } = await cameraApp(options)
  await expectCameraRoutesDenied(app, headers)
  expect(isCameraTurnActive).not.toHaveBeenCalled()
})

test('keeps MCP callbacks outside Camera Studio routes', async () => {
  const { app, scope, turnScope, isCameraTurnActive } = await cameraApp({ localGuard: false })
  const headers = delegatedHeaders(sign('mcp-app-api', scope))
  expect((await app.inject({ url: `/api/dramas/${DRAMA}/characters`, headers })).statusCode).toBe(200)
  await expectCameraRoutesDenied(app, headers)
  const withTurn = delegatedHeaders(sign('mcp-app-api', turnScope))
  await expectCameraRoutesDenied(app, withTurn, 401, 'INVALID_AGENT_DELEGATION')
  expect(isCameraTurnActive).not.toHaveBeenCalled()
})

test.each([3, 4])('renames and deletes only the verified scene in protocol %i', async (protocol) => {
  const { app, headers, activeTurns } = await cameraApp()
  const create = async (url: string) => (await app.inject({
    method: 'POST', url, headers: windowHeaders, payload: { name: 'Dock', protocol },
  })).json().scene.id as string
  const id = await create(scenesUrl)
  const other = await create(`/api/dramas/${OTHER_DRAMA}/scenes3d`)
  const change = (sceneId: string, payload: object) => app.inject({
    method: 'POST', url: `${scenesUrl}/${sceneId}/catalog`, headers, payload,
  })
  const rename = { action: 'rename', expectedRevision: 1, expectedName: 'Dock', name: 'Harbor' }
  expect((await change(other, rename)).statusCode).toBe(404)
  expect((await change(id, { ...rename, state: {} })).statusCode).toBe(400)
  const renamed = await change(id, rename)
  expect(renamed.statusCode).toBe(200)
  const revision = protocol === 4 ? 1 : 2
  expect(renamed.json().scene).toMatchObject({ id, name: 'Harbor', revision })
  const remove = { action: 'delete', expectedName: 'Harbor', expectedRevision: revision }
  expect((await change(id, { ...remove, expectedName: 'Dock' })).statusCode).toBe(412)
  expect((await change(id, { ...remove, expectedRevision: revision + 1 })).statusCode).toBe(412)
  expect((await change(other, remove)).statusCode).toBe(404)
  expect((await change(id, remove)).statusCode).toBe(204)
  expect((await app.inject({ url: scenesUrl, headers })).json().scenes).toEqual([])
  const remaining = await create(scenesUrl)
  activeTurns.clear()
  expect((await change(remaining, rename)).statusCode).toBe(403)
  expect((await change(remaining, { action: 'delete', expectedName: 'Dock', expectedRevision: 1 })).statusCode).toBe(403)
})
