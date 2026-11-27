import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { and, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { AGENT_DELEGATION_HEADER, createAgentDelegationSigner } from '@dreamloom/agent-runtime/delegation'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { dramaMembers } from '../src/db/schema.js'
import type { PrincipalProvider } from '../src/identity.js'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerDrama } from '../src/tenancy.js'

const { privateKey } = generateKeyPairSync('ed25519')
const remoteAgent = { origin: new URL('http://127.0.0.1:8788'), privateKey, mcpOnly: true }
const principalProvider: PrincipalProvider = {
  async resolve(request) {
    const userId = request.headers['x-test-user']
    if (typeof userId !== 'string') throw Object.assign(new Error('authentication required'), { statusCode: 401 })
    return { userId, actorType: userId === 'agent' ? 'agent' : 'user', scopes: ['drama:read'] }
  },
}

let directory: string
let system: FastifyInstance
let sessionId: string
let viewerSessionId: string

function endpoint(dramaId = 'shared', id = sessionId) {
  return `/api/dramas/${dramaId}/agent/sessions/${id}/mcp`
}

function issue(userId?: string, mcpPath = endpoint()) {
  return system.inject({
    method: 'POST', url: `${mcpPath}/credentials`,
    headers: userId ? { 'x-test-user': userId } : {},
    payload: { userId: 'bob', dramaId: 'other', sessionId: 'another' },
  })
}

function refresh(refreshToken: string, mcpPath = endpoint(), server = system) {
  return server.inject({
    method: 'POST', url: `${mcpPath}/credentials/refresh`,
    headers: { authorization: `Bearer ${refreshToken}`, 'x-test-user': 'bob' },
  })
}

async function expectUsable(token: string, mcpPath = endpoint()) {
  const response = await system.inject({ url: mcpPath, headers: { authorization: `Bearer ${token}` } })
  expect(response.statusCode).toBe(405)
}

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dreamloom-mcp-credentials-'))
  system = await buildServer({
    dbPath: join(directory, 'app.db'), assetStorage: createLocalObjectStorage(directory), remoteAgent, principalProvider,
  })
  await registerDrama(system.db, 'shared', 'Shared', 'alice')
  await registerDrama(system.db, 'other', 'Other', 'alice')
  await system.db.insert(dramaMembers).values([
    { dramaId: 'shared', userId: 'bob', role: 'editor', createdAt: 1 },
    { dramaId: 'shared', userId: 'viewer', role: 'viewer', createdAt: 1 },
    { dramaId: 'shared', userId: 'agent', role: 'editor', createdAt: 1 },
  ])
  const store = new AgentSessionsStore(system.db)
  sessionId = (await store.create('shared', 'alice')).id
  viewerSessionId = (await store.create('shared', 'viewer')).id
})

afterAll(async () => {
  await system?.close()
  if (directory) await rm(directory, { recursive: true, force: true })
})

test('issues credentials only to the authenticated session owner with current membership', async () => {
  expect((await issue()).statusCode).toBe(401)
  expect((await issue('bob')).statusCode).toBe(404)
  expect((await issue('non-member')).statusCode).toBe(404)
  expect((await issue('agent')).statusCode).toBe(403)
  expect((await issue('alice', endpoint('other'))).statusCode).toBe(404)
  const response = await issue('alice')
  expect(response.statusCode).toBe(200)
  expect(response.headers['cache-control']).toBe('no-store')
  const { accessToken, refreshToken } = response.json()
  await expectUsable(accessToken)
  expect((await system.inject({ url: endpoint(), headers: { authorization: `Bearer ${refreshToken}` } })).statusCode).toBe(401)
  expect((await refresh(accessToken)).statusCode).toBe(401)
  const sign = createAgentDelegationSigner(privateKey)
  for (const purpose of ['app-api', 'mcp-app-api'] as const) {
    const delegated = await system.inject({
      method: 'POST', url: `${endpoint()}/credentials`,
      headers: { [AGENT_DELEGATION_HEADER]: sign(purpose, { dramaId: 'shared', userId: 'alice', sessionId }) },
      payload: {},
    })
    expect(delegated.statusCode).toBe(403)
  }
})

test('authenticates MCP endpoints with their bearer credentials when a callback header is present', async () => {
  const issued = await issue('alice')
  expect(issued.statusCode).toBe(200)
  const { accessToken, refreshToken } = issued.json()
  const sign = createAgentDelegationSigner(privateKey)
  const headers = { [AGENT_DELEGATION_HEADER]: sign('app-api', { dramaId: 'shared', userId: 'alice', sessionId }) }
  const access = await system.inject({ url: endpoint(), headers: { ...headers, authorization: `Bearer ${accessToken}` } })
  expect(access.statusCode).toBe(405)
  const rotated = await system.inject({
    method: 'POST', url: `${endpoint()}/credentials/refresh`,
    headers: { ...headers, authorization: `Bearer ${refreshToken}` },
  })
  expect(rotated.statusCode).toBe(200)
})

test('rotates once across concurrent requests after the access token expires', async () => {
  const replica = await buildServer({
    dbPath: join(directory, 'app.db'), assetStorage: createLocalObjectStorage(directory), remoteAgent, principalProvider,
  })
  const clock = vi.spyOn(Date, 'now')
  try {
    const initial = await issue('alice')
    expect(initial.statusCode).toBe(200)
    const { accessToken, accessTokenExpiresAt, refreshToken, refreshTokenExpiresAt } = initial.json()
    clock.mockReturnValue(accessTokenExpiresAt + 1)
    expect((await system.inject({ url: endpoint(), headers: { authorization: `Bearer ${accessToken}` } })).statusCode).toBe(401)
    expect((await refresh(refreshToken, endpoint('other'))).statusCode).toBe(401)
    expect((await refresh(refreshToken, endpoint('shared', viewerSessionId))).statusCode).toBe(401)
    const outcomes = await Promise.all([refresh(refreshToken), refresh(refreshToken, endpoint(), replica)])
    expect(outcomes.map(result => result.statusCode).sort()).toEqual([200, 401])
    const rotated = outcomes.find(result => result.statusCode === 200)!
    expect(rotated.headers['cache-control']).toBe('no-store')
    const next = rotated.json()
    expect(next.refreshToken).not.toBe(refreshToken)
    expect(next.refreshTokenExpiresAt).toBe(refreshTokenExpiresAt)
    await expectUsable(next.accessToken)
    clock.mockReturnValue(refreshTokenExpiresAt)
    expect((await refresh(next.refreshToken)).statusCode).toBe(401)
  } finally {
    clock.mockRestore()
    await replica.close()
  }
})

test('rechecks viewer membership at refresh time', async () => {
  const mcpPath = endpoint('shared', viewerSessionId)
  const initial = await issue('viewer', mcpPath)
  expect(initial.statusCode).toBe(200)
  const result = await refresh(initial.json().refreshToken, mcpPath)
  expect(result.statusCode).toBe(200)
  await expectUsable(result.json().accessToken, mcpPath)
  await system.db.delete(dramaMembers)
    .where(and(eq(dramaMembers.dramaId, 'shared'), eq(dramaMembers.userId, 'viewer')))
  expect((await refresh(result.json().refreshToken, mcpPath)).statusCode).toBe(404)
  const access = await system.inject({
    url: mcpPath, headers: { authorization: `Bearer ${result.json().accessToken}` },
  })
  expect(access.statusCode).toBe(404)
})

test('leaves the default local server on CLI-issued access tokens', async () => {
  const local = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(directory), remoteAgent })
  try {
    await registerDrama(local.db, 'local')
    const session = await new AgentSessionsStore(local.db).create('local', 'user_local')
    const mcpPath = endpoint('local', session.id)
    const result = await local.inject({ method: 'POST', url: `${mcpPath}/credentials`, payload: {} })
    expect(result.statusCode).toBe(404)
    const sign = createAgentDelegationSigner(privateKey)
    const bearer = sign('mcp-client', { dramaId: 'local', userId: 'user_local', sessionId: session.id })
    expect((await local.inject({ url: mcpPath, headers: { authorization: `Bearer ${bearer}` } })).statusCode).toBe(405)
  } finally {
    await local.close()
  }
})
