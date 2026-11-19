import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { buildAgentSystemPrompt } from '@dreamloom/agent-runtime/agent/prompt'
import { createInjectAgentApi } from '../src/agent/tools/api.js'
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
    writeFileSync(join(skillsTmp, 'system-operation.md'), `# 临时系统操作指南\n\n${SYSTEM_MARKER}\n`)
    writeFileSync(join(skillsTmp, 'screenwriting.md'), `# 临时剧本创作原则\n\n${SCREENWRITING_MARKER}\n`)
    mkdirSync(join(skillsTmp, 'tmp-skill'), { recursive: true })
    writeFileSync(
      join(skillsTmp, 'tmp-skill', 'SKILL.md'),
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
