import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { generateKeyPairSync } from 'node:crypto'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { buildAgentSystemPrompt } from '@dreamloom/agent-runtime/agent/prompt'
import { AGENT_DELEGATION_HEADER, createAgentDelegationSigner } from '@dreamloom/agent-runtime/delegation'
import { createInjectAgentApi } from '../src/agent/tools/api.js'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { dramaMembers } from '../src/db/schema.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const WS = 'dreamloom'
const TOKEN = 'desktop-local-secret'

let tmp: string
let assetsDir: string
let storage: ReturnType<typeof createLocalObjectStorage>

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'dreamloom-desktop-hosting-'))
  assetsDir = join(tmp, 'assets')
  storage = createLocalObjectStorage(assetsDir)
})

afterAll(() => {
  rmSync(tmp, { recursive: true, force: true })
})

async function guardedApp(localApiToken?: string): Promise<FastifyInstance> {
  return buildServer({
    dbPath: ':memory:',
    assetStorage: storage,
    ...(localApiToken ? { localApiToken } : {}),
  })
}

async function guardedAgentApp() {
  const { privateKey } = generateKeyPairSync('ed25519')
  const app = await buildServer({
    dbPath: ':memory:',
    assetStorage: storage,
    localApiToken: TOKEN,
    remoteAgent: { origin: () => undefined, privateKey },
  })
  return { app, sign: createAgentDelegationSigner(privateKey), sessions: new AgentSessionsStore(app.db) }
}

describe('local API token guard', () => {
  test('no token configured → no guard, health is open as before', async () => {
    const app = await guardedApp()
    try {
      const res = await app.inject({ method: 'GET', url: '/api/health' })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ ok: true })
    } finally {
      await app.close()
    }
  })

  test('token configured → missing or wrong token replies 401 UNAUTHORIZED_LOCAL_ACCESS', async () => {
    const app = await guardedApp(TOKEN)
    try {
      const missing = await app.inject({ method: 'GET', url: '/api/health', headers: { host: '127.0.0.1:12345' } })
      expect(missing.statusCode).toBe(401)
      expect(missing.json().error.code).toBe('UNAUTHORIZED_LOCAL_ACCESS')

      const wrong = await app.inject({
        method: 'GET',
        url: '/api/health',
        headers: { host: '127.0.0.1:12345', 'x-dreamloom-local-token': 'not-the-token' },
      })
      expect(wrong.statusCode).toBe(401)
      expect(wrong.json().error.code).toBe('UNAUTHORIZED_LOCAL_ACCESS')
    } finally {
      await app.close()
    }
  })

  test('token configured → correct token + 127.0.0.1 host passes; other hosts are rejected', async () => {
    const app = await guardedApp(TOKEN)
    try {
      const ok = await app.inject({
        method: 'GET',
        url: '/api/health',
        headers: { host: '127.0.0.1:12345', 'x-dreamloom-local-token': TOKEN },
      })
      expect(ok.statusCode).toBe(200)

      for (const host of ['evil.com', 'localhost:3000', 'localhost']) {
        const res = await app.inject({
          method: 'GET',
          url: '/api/health',
          headers: { host, 'x-dreamloom-local-token': TOKEN },
        })
        expect(res.statusCode, `host ${host} must be rejected`).toBe(401)
        expect(res.json().error.code).toBe('UNAUTHORIZED_LOCAL_ACCESS')
      }
    } finally {
      await app.close()
    }
  })

  test('authorizes window requests and signed Agent callbacks separately', async () => {
    const { app, sign, sessions } = await guardedAgentApp()
    try {
      await registerTestDramas(app, [WS, 'other'])
      const { id: sessionId } = await sessions.create(WS, LOCAL_USER_ID)
      const grant = sign('app-api', { dramaId: WS, userId: LOCAL_USER_ID, sessionId })
      const headers = { host: '127.0.0.1:12345', [AGENT_DELEGATION_HEADER]: grant }
      const windowHeaders = { host: headers.host, 'x-dreamloom-local-token': TOKEN }
      const scopedUrl = `/api/dramas/${WS}/agent/sessions/${sessionId}/messages`
      const charactersUrl = `/api/dramas/${WS}/characters`
      const catalogUrl = `/api/dramas/${WS}/agent/asset-catalog`
      expect((await app.inject({ url: scopedUrl, headers })).statusCode).toBe(200)
      expect((await app.inject({ url: charactersUrl, headers })).statusCode).toBe(200)
      expect((await app.inject({ url: catalogUrl, headers })).statusCode).toBe(200)
      expect((await app.inject({ url: charactersUrl, headers: windowHeaders })).statusCode).toBe(200)
      expect((await app.inject({ url: catalogUrl, headers: windowHeaders })).statusCode).toBe(404)

      for (const url of ['/api/health', '/api/app-info', '/api/settings/providers', `/api/dramas/${WS}/agent/sessions`]) {
        const denied = await app.inject({ url, headers })
        expect(denied.statusCode, url).toBe(403)
        expect(denied.json().error.code, url).toBe('AGENT_SCOPE_FORBIDDEN')
        expect((await app.inject({ url, headers: windowHeaders })).statusCode, url).toBe(200)
      }
      const both = await app.inject({ url: '/api/settings/providers', headers: { ...headers, ...windowHeaders } })
      expect(both.statusCode).toBe(403)
      expect((await app.inject({ url: '/api/dramas/other/characters', headers })).statusCode).toBe(403)
      expect((await app.inject({ url: scopedUrl.replace(sessionId, 'another-session'), headers })).statusCode).toBe(403)
    } finally {
      await app.close()
    }
  })

  test('requires an unexpired desktop callback grant even when a window token is supplied', async () => {
    const { app, sign, sessions } = await guardedAgentApp()
    try {
      await registerTestDramas(app, [WS])
      const { id: sessionId } = await sessions.create(WS, LOCAL_USER_ID)
      const scope = { dramaId: WS, userId: LOCAL_USER_ID, sessionId }
      const grant = sign('app-api', scope)
      const host = '127.0.0.1:12345'
      const url = `/api/dramas/${WS}/characters`
      const wrongHost = await app.inject({ url, headers: { host: 'localhost:12345', [AGENT_DELEGATION_HEADER]: grant } })
      expect(wrongHost.statusCode).toBe(401)
      const tampered = grant.replace(/^./, (first) => first === 'A' ? 'B' : 'A')
      const invalidGrants = [
        tampered,
        sign('app-api', scope, Date.now() - 16 * 60_000),
        sign('chat', scope),
        sign('app-api', { dramaId: WS, userId: LOCAL_USER_ID }),
        sign('mcp-app-api', scope),
      ]
      for (const delegation of invalidGrants) {
        const denied = await app.inject({ url, headers: { host, [AGENT_DELEGATION_HEADER]: delegation } })
        expect(denied.statusCode).toBe(401)
        expect(denied.json().error.code).toBe('UNAUTHORIZED_LOCAL_ACCESS')
      }
      const wrongPurpose = await app.inject({
        url, headers: { host, 'x-dreamloom-local-token': TOKEN, [AGENT_DELEGATION_HEADER]: sign('mcp-app-api', scope) },
      })
      expect(wrongPurpose.statusCode).toBe(401)
    } finally {
      await app.close()
    }
  })

  test('checks the stored session scope on every Agent callback', async () => {
    const { app, sign, sessions } = await guardedAgentApp()
    try {
      await registerTestDramas(app, [WS, 'other'])
      await app.db.insert(dramaMembers).values({ dramaId: WS, userId: 'another-member', role: 'editor', createdAt: 1 })
      const foreignUserSession = await sessions.create(WS, 'another-member')
      const foreignDramaSession = await sessions.create('other', LOCAL_USER_ID)
      const { id: sessionId } = await sessions.create(WS, LOCAL_USER_ID)
      const scope = { dramaId: WS, userId: LOCAL_USER_ID, sessionId }
      const grant = sign('app-api', scope)
      const callback = (url: string, delegation: string) => app.inject({
        url, headers: { host: '127.0.0.1:12345', [AGENT_DELEGATION_HEADER]: delegation },
      })
      const charactersUrl = `/api/dramas/${WS}/characters`
      expect((await callback(charactersUrl, grant)).statusCode).toBe(200)
      for (const { id } of [foreignUserSession, foreignDramaSession]) {
        const denied = await callback(charactersUrl, sign('app-api', { ...scope, sessionId: id }))
        expect(denied.statusCode).toBe(404)
        expect(denied.json().error.code).toBe('SESSION_NOT_FOUND')
      }

      await sessions.remove(WS, LOCAL_USER_ID, sessionId)
      for (const url of [charactersUrl, `/api/dramas/${WS}/agent/sessions/${sessionId}/messages`]) {
        const denied = await callback(url, grant)
        expect(denied.statusCode, url).toBe(404)
        expect(denied.json().error.code, url).toBe('SESSION_NOT_FOUND')
      }
    } finally {
      await app.close()
    }
  })

  test('rechecks the current member role on each signed Agent callback', async () => {
    const { app, sign, sessions } = await guardedAgentApp()
    try {
      await registerTestDramas(app, [WS])
      const { id: sessionId } = await sessions.create(WS, LOCAL_USER_ID)
      const grant = sign('app-api', { dramaId: WS, userId: LOCAL_USER_ID, sessionId })
      const headers = { host: '127.0.0.1:12345', [AGENT_DELEGATION_HEADER]: grant }
      const read = () => app.inject({ url: `/api/dramas/${WS}/characters`, headers })
      const write = () => app.inject({
        method: 'PUT', url: `/api/dramas/${WS}/preferences/agent-auth`, headers, payload: { value: 'test' },
      })
      expect((await write()).statusCode).toBe(204)

      const member = and(eq(dramaMembers.dramaId, WS), eq(dramaMembers.userId, LOCAL_USER_ID))
      await app.db.update(dramaMembers).set({ role: 'viewer' }).where(member)
      expect((await read()).statusCode).toBe(200)
      const viewerWrite = await write()
      expect(viewerWrite.statusCode).toBe(403)
      expect(viewerWrite.json().error.code).toBe('DRAMA_WRITE_FORBIDDEN')

      await app.db.delete(dramaMembers).where(member)
      const revoked = await read()
      expect(revoked.statusCode).toBe(404)
      expect(revoked.json().error.code).toBe('DRAMA_NOT_FOUND')
    } finally {
      await app.close()
    }
  })

  test.each(['characters', 'sets'])('keeps signed %s relation writes in the granted drama', async (collection) => {
    const { app, sign, sessions } = await guardedAgentApp()
    try {
      await registerTestDramas(app, [WS, 'other'])
      const { id: sessionId } = await sessions.create(WS, LOCAL_USER_ID)
      const grant = sign('app-api', { dramaId: WS, userId: LOCAL_USER_ID, sessionId })
      const host = '127.0.0.1:12345'
      const windowHeaders = { host, 'x-dreamloom-local-token': TOKEN }
      const originalUrl = `/api/dramas/other/${collection}/relations`
      const callbackUrl = `/api/dramas/${WS}/${collection}/relations`
      const relation = { id: 'relation_1', fromId: 'first', toId: 'second', label: 'original', createdAt: 1 }
      const created = await app.inject({
        method: 'PUT', url: `${originalUrl}/${relation.id}`, headers: windowHeaders, payload: relation,
      })
      expect(created.statusCode).toBe(204)

      const headers = { host, [AGENT_DELEGATION_HEADER]: grant }
      const denied = await app.inject({
        method: 'PUT', url: `${callbackUrl}/${relation.id}`, headers, payload: { ...relation, label: 'changed' },
      })
      expect(denied.statusCode).toBe(404)
      expect(denied.json().error.code).toBe('NOT_FOUND')
      expect((await app.inject({ url: originalUrl, headers: windowHeaders })).json()).toEqual({ relations: [relation] })
      expect((await app.inject({ url: callbackUrl, headers })).json()).toEqual({ relations: [] })
    } finally {
      await app.close()
    }
  })

  test('AgentApi forwards the caller host and token for guarded entity reads and writes', async () => {
    const app = await guardedApp(TOKEN)
    try {
      await registerTestDramas(app, [WS])
      const api = createInjectAgentApi(app, WS, { host: '127.0.0.1:12345', localApiToken: TOKEN })
      const before = await api.listCharacters()
      expect(before).toEqual({ ok: true, value: [] })

      const character = { id: 'character_agent', name: '林萧', color: 'slate', createdAt: 1 }
      expect(await api.upsertCharacter(character)).toEqual({ ok: true, value: null })
      const after = await api.listCharacters()
      expect(after).toEqual({ ok: true, value: [expect.objectContaining(character)] })
    } finally {
      await app.close()
    }
  })

  test('after listen, only the actual bound 127.0.0.1 port is accepted', async () => {
    const app = await guardedApp(TOKEN)
    // fetch 禁止覆写 Host 头,这里用 node:http 直连构造任意 Host。
    const get = (port: number, headers: Record<string, string>) =>
      new Promise<{ status: number }>((resolve, reject) => {
        http.get({ host: '127.0.0.1', port, path: '/api/health', headers }, (res) => {
          res.resume()
          res.on('end', () => resolve({ status: res.statusCode ?? 0 }))
        }).on('error', reject)
      })
    try {
      await app.listen({ host: '127.0.0.1', port: 0 })
      const address = app.server.address()
      const port = typeof address === 'object' && address !== null ? address.port : null
      expect(port).not.toBeNull()

      const ok = await get(port!, { 'x-dreamloom-local-token': TOKEN })
      expect(ok.status).toBe(200)

      const wrongPort = await get(port!, { host: '127.0.0.1:1', 'x-dreamloom-local-token': TOKEN })
      expect(wrongPort.status).toBe(401)

      const wrongHost = await get(port!, { host: 'localhost', 'x-dreamloom-local-token': TOKEN })
      expect(wrongHost.status).toBe(401)
    } finally {
      await app.close()
    }
  })
})

describe('agentSkillsDir plumbing', () => {
  const SYSTEM_MARKER = 'TMP-SYSTEM-GUIDE-MARKER-7f3a'
  const SCREENWRITING_MARKER = 'TMP-SCREENWRITING-GUIDE-MARKER-b21c'

  let skillsTmp: string
  let skillsDir: URL

  beforeAll(() => {
    skillsTmp = mkdtempSync(join(tmpdir(), 'dreamloom-tmp-skills-'))
    skillsDir = new URL(`file://${skillsTmp}/`)
    mkdirSync(join(skillsTmp, 'system/system-operation/references'), { recursive: true })
    mkdirSync(join(skillsTmp, 'system/screenplay-operations/references'), { recursive: true })
    writeFileSync(join(skillsTmp, 'system/system-operation/references/operations.md'), `# 临时系统操作指南\n\n${SYSTEM_MARKER}\n`)
    writeFileSync(join(skillsTmp, 'system/screenplay-operations/references/operations.md'), `# 临时剧本创作原则\n\n${SCREENWRITING_MARKER}\n`)
    mkdirSync(join(skillsTmp, 'creative/tmp-skill'), { recursive: true })
    writeFileSync(
      join(skillsTmp, 'creative/tmp-skill', 'SKILL.md'),
      '---\nname: tmp-skill\ndescription: 测试用最小 Skill。\nmetadata:\n  version: "0.0.1"\n---\n\n# 临时技能\n',
    )
  })

  afterAll(() => {
    rmSync(skillsTmp, { recursive: true, force: true })
  })

  test('buildServer decorates app.agentSkillsDir and the prompt builder honors it', async () => {
    const app = await buildServer({ dbPath: ':memory:', assetStorage: storage, agentSkillsDir: skillsDir })
    try {
      expect(app.agentSkillsDir).toBe(skillsDir)
      const prompt = buildAgentSystemPrompt(app.agentSkillsDir)
      expect(prompt).toContain(SYSTEM_MARKER)
      expect(prompt).toContain(SCREENWRITING_MARKER)
      expect(prompt).toContain('tmp-skill')
      expect(prompt).not.toContain('storyboarding')
    } finally {
      await app.close()
    }
  })

  test('agent chat route still reaches PROVIDER_NOT_CONFIGURED with the injected skills dir', async () => {
    const app = await buildServer({ dbPath: ':memory:', assetStorage: storage, agentSkillsDir: skillsDir })
    try {
      await registerTestDramas(app, [WS])
      const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
      expect(created.statusCode).toBe(200)
      const { session } = created.json()
      const res = await app.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: { sessionId: session.id, messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] },
      })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe('PROVIDER_NOT_CONFIGURED')
    } finally {
      await app.close()
    }
  })
})

describe('SQLite lifecycle', () => {
  test('app.close() closes the better-sqlite3 client', async () => {
    const app = await guardedApp()
    expect((app.db as any).$client.open).toBe(true)
    await app.close()
    expect((app.db as any).$client.open).toBe(false)
  })
})
