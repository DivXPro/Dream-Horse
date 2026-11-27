import { createHash, generateKeyPairSync } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { and, eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import { AGENT_DELEGATION_HEADER, createAgentDelegationSigner } from '@dreamloom/agent-runtime/delegation'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { dramaMembers } from '../src/db/schema.js'
import { buildServer } from '../src/server.js'
import type { BuildServerOptions } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerDrama } from '../src/tenancy.js'

const origin = 'https://dreamloom.example'
const redirectUri = 'http://127.0.0.1:49152/callback?client=example'
const verifier = 'a'.repeat(43)
const challenge = createHash('sha256').update(verifier).digest('base64url')
const { privateKey } = generateKeyPairSync('ed25519')
const remoteAgent = { origin: new URL('http://127.0.0.1:8788'), privateKey, mcpOnly: true }
let system: FastifyInstance
let path: string
let otherPath: string
let clientId: string
let directory: string
let serverOptions: BuildServerOptions

function register(callback = redirectUri) {
  return system.inject({
    method: 'POST', url: '/oauth/register',
    payload: {
      client_name: '<Example>', redirect_uris: [callback], token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
    },
  })
}

function authorize(overrides: Record<string, string> = {}, userId: string | null = 'alice') {
  const query = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri,
    code_challenge: challenge, code_challenge_method: 'S256', state: 'client-state',
    resource: `${origin}${path}`, ...overrides,
  })
  return system.inject({ url: `/oauth/authorize?${query}`, headers: userId ? { 'x-test-user': userId } : {} })
}

function confirm(ticket: string, options: { userId?: string; origin?: string; decision?: string } = {}) {
  return system.inject({
    method: 'POST', url: '/oauth/authorize',
    headers: {
      'x-test-user': options.userId ?? 'alice', origin: options.origin ?? origin,
      'content-type': 'application/x-www-form-urlencoded',
    },
    payload: new URLSearchParams({ ticket, decision: options.decision ?? 'allow' }).toString(),
  })
}

function token(fields: Record<string, string>, server = system) {
  return server.inject({
    method: 'POST', url: '/oauth/token', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ client_id: clientId, resource: `${origin}${path}`, ...fields }).toString(),
  })
}

function exchange(code: string, overrides: Record<string, string> = {}, server = system) {
  return token({
    grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri, ...overrides,
  }, server)
}

const getTicket = (html: string) => /name="ticket" value="([^"]+)"/.exec(html)?.[1] ?? ''

async function authorizeCode() {
  const page = await authorize()
  expect(page.statusCode).toBe(200)
  const response = await confirm(getTicket(page.body))
  expect(response.statusCode).toBe(303)
  const redirect = new URL(response.headers.location!)
  expect(redirect.searchParams.get('client')).toBe('example')
  expect(redirect.searchParams.get('state')).toBe('client-state')
  return redirect.searchParams.get('code')!
}

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'dreamloom-mcp-oauth-'))
  serverOptions = {
    dbPath: join(directory, 'app.db'), assetStorage: createLocalObjectStorage(directory), remoteAgent, mcpOAuthOrigin: origin,
    principalProvider: {
      async resolve(request) {
        const userId = request.headers['x-test-user']
        if (typeof userId !== 'string') throw Object.assign(new Error('authentication required'), { statusCode: 401 })
        return { userId, actorType: 'user', scopes: ['drama:read', 'drama:write'] }
      },
    },
  }
  system = await buildServer(serverOptions)
  await registerDrama(system.db, 'shared', 'Shared', 'alice')
  await registerDrama(system.db, 'other', 'Other', 'alice')
  await system.db.insert(dramaMembers).values({ dramaId: 'shared', userId: 'bob', role: 'editor', createdAt: 1 })
  const sessions = new AgentSessionsStore(system.db)
  path = `/api/dramas/shared/agent/sessions/${(await sessions.create('shared', 'alice')).id}/mcp`
  otherPath = `/api/dramas/other/agent/sessions/${(await sessions.create('other', 'alice')).id}/mcp`
})

afterAll(async () => {
  await system?.close()
  if (directory) await rm(directory, { recursive: true, force: true })
})

beforeEach(async () => {
  clientId = (await register()).json().client_id
})

test('advertises canonical session discovery and registers a public client without a login', async () => {
  const challenge = await system.inject({ url: path, headers: { host: 'untrusted.example' } })
  const metadataPath = `/.well-known/oauth-protected-resource${path}`
  expect(challenge.statusCode).toBe(401)
  expect(challenge.headers['www-authenticate']).toContain(`${origin}${metadataPath}`)
  expect((await system.inject(metadataPath)).json()).toMatchObject({
    resource: `${origin}${path}`, authorization_servers: [origin],
  })
  const issuer = await system.inject({
    url: '/.well-known/oauth-authorization-server', headers: { [AGENT_DELEGATION_HEADER]: 'unused' },
  })
  expect(issuer.json()).toMatchObject({
    issuer: origin, authorization_endpoint: `${origin}/oauth/authorize`, token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`, code_challenge_methods_supported: ['S256'],
  })
  const response = await register()
  expect(response.statusCode).toBe(201)
  expect(response.json()).toMatchObject({ redirect_uris: [redirectUri], token_endpoint_auth_method: 'none' })
  expect((await register('https://example.com/callback#fragment')).statusCode).toBe(400)
  expect((await register('http://example.com/callback')).statusCode).toBe(400)
})

test('requires the authenticated session owner, exact redirect and resource, and S256', async () => {
  expect((await authorize({}, null)).statusCode).toBe(401)
  for (const user of ['bob', 'non-member']) expect((await authorize({}, user)).statusCode).toBe(404)
  for (const invalid of [
    { client_id: `${clientId}x` }, { redirect_uri: 'https://unregistered.example/callback' },
  ]) expect((await authorize(invalid)).statusCode).toBe(400)
  for (const invalid of [
    { resource: `https://untrusted.example${path}` }, { code_challenge_method: 'plain' }, { code_challenge: '' },
  ]) {
    const response = await authorize(invalid)
    expect(response.statusCode).toBe(303)
    expect(new URL(response.headers.location!).searchParams.get('error')).toMatch(/^invalid_(target|request)$/)
  }
  const page = await authorize({ user_id: 'bob' })
  expect(page.headers['cache-control']).toBe('no-store')
  expect(page.body).toContain('&lt;Example&gt;')
  expect(page.body).toContain('127.0.0.1')
  const ticket = getTicket(page.body)
  expect((await confirm(ticket, { origin: 'https://untrusted.example' })).statusCode).toBe(403)
  expect((await confirm(ticket, { userId: 'bob' })).statusCode).toBe(404)
  const declined = await confirm(ticket, { decision: 'deny' })
  expect(declined.statusCode).toBe(303)
  expect(new URL(declined.headers.location!).searchParams.get('error')).toBe('access_denied')
  expect((await confirm(ticket)).statusCode).toBe(400)
})

test('exchanges a short-lived code once and binds access and rotation to the session and client', async () => {
  const code = await authorizeCode()
  for (const invalid of [
    { code_verifier: 'b'.repeat(43) }, { redirect_uri: 'https://unregistered.example/callback' },
    { resource: `${origin}${otherPath}` }, { client_id: (await register()).json().client_id },
  ]) expect((await exchange(code, invalid)).json()).toMatchObject({ error: 'invalid_grant' })

  const replica = await buildServer(serverOptions)
  const outcomes = await Promise.all([exchange(code), exchange(code, {}, replica)]).finally(() => replica.close())
  expect(outcomes.map((result) => result.statusCode).sort()).toEqual([200, 400])
  const result = outcomes.find((response) => response.statusCode === 200)!
  expect(result.headers['cache-control']).toBe('no-store')
  expect(result.json()).toMatchObject({ token_type: 'Bearer', scope: 'mcp:tools', expires_in: expect.any(Number) })
  const { access_token: access, refresh_token: refresh } = result.json()
  const headers = { authorization: `Bearer ${access}` }
  expect((await system.inject({ url: path, headers })).statusCode).toBe(405)
  expect((await system.inject({ url: otherPath, headers })).statusCode).toBe(401)
  expect((await system.inject({
    method: 'POST', url: `${path}/credentials/refresh`, headers: { authorization: `Bearer ${refresh}` },
  })).statusCode).toBe(401)
  const refreshFields = { grant_type: 'refresh_token', refresh_token: refresh }
  expect((await token({ ...refreshFields, resource: `${origin}${otherPath}` })).statusCode).toBe(400)
  expect((await token({ ...refreshFields, client_id: (await register()).json().client_id })).statusCode).toBe(400)
  const rotated = await token(refreshFields)
  expect(rotated.statusCode).toBe(200)
  const next = rotated.json().refresh_token
  expect(next).not.toBe(refresh)
  expect((await token(refreshFields)).json()).toMatchObject({ error: 'invalid_grant' })
  expect((await token({ ...refreshFields, refresh_token: next })).json()).toMatchObject({ error: 'invalid_grant' })
})

test('rejects expired codes and rechecks membership at exchange, refresh and access', async () => {
  const expired = await authorizeCode()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000)
  try {
    expect((await exchange(expired)).json()).toMatchObject({ error: 'invalid_grant' })
  } finally {
    clock.mockRestore()
  }
  const validCode = await authorizeCode()
  const unexchanged = await authorizeCode()
  const issued = await exchange(validCode)
  expect(issued.statusCode).toBe(200)
  const { access_token: access, refresh_token: refresh } = issued.json()
  await system.db.delete(dramaMembers).where(and(eq(dramaMembers.dramaId, 'shared'), eq(dramaMembers.userId, 'alice')))
  expect((await exchange(unexchanged)).json()).toMatchObject({ error: 'invalid_grant' })
  expect((await token({ grant_type: 'refresh_token', refresh_token: refresh })).json()).toMatchObject({ error: 'invalid_grant' })
  expect((await system.inject({ url: path, headers: { authorization: `Bearer ${access}` } })).statusCode).toBe(404)
  await system.db.insert(dramaMembers).values({ dramaId: 'shared', userId: 'alice', role: 'owner', createdAt: 1 })
})

test('allows one competing refresh across instances and invalidates the chain on replay', async () => {
  const result = await exchange(await authorizeCode())
  expect(result.statusCode).toBe(200)
  const fields = { grant_type: 'refresh_token', refresh_token: result.json().refresh_token }
  const replica = await buildServer(serverOptions)
  try {
    const outcomes = await Promise.all([token(fields), token(fields, replica)])
    expect(outcomes.map((response) => response.statusCode).sort()).toEqual([200, 400])
    const refreshToken = outcomes.find((response) => response.statusCode === 200)!.json().refresh_token
    expect((await token({ ...fields, refresh_token: refreshToken })).json()).toMatchObject({ error: 'invalid_grant' })
  } finally {
    await replica.close()
  }
})

test('keeps the default local server on CLI-issued bearer credentials', async () => {
  const local = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(directory), remoteAgent })
  try {
    await registerDrama(local.db, 'local')
    const { id: sessionId } = await new AgentSessionsStore(local.db).create('local', 'user_local')
    const url = `/api/dramas/local/agent/sessions/${sessionId}/mcp`
    expect((await local.inject('/.well-known/oauth-authorization-server')).statusCode).toBe(404)
    expect((await local.inject(url)).headers['www-authenticate']).toBe('Bearer')
    const bearer = createAgentDelegationSigner(privateKey)('mcp-client', { dramaId: 'local', userId: 'user_local', sessionId })
    expect((await local.inject({ url, headers: { authorization: `Bearer ${bearer}` } })).statusCode).toBe(405)
  } finally {
    await local.close()
  }
})
