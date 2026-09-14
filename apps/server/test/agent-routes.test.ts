import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import type { AgentLlmProvider } from '../src/agent/llm/index.js'

const WS = 'workspace_dreamloom'
let app: FastifyInstance
let tmp: string

function mockProvider(): AgentLlmProvider {
  return {
    id: 'mock',
    capabilities: { models: ['mock-1'], toolCalling: true },
    model: () =>
      new MockLanguageModelV3({
        doStream: async () => ({
          stream: simulateReadableStream({
            chunks: [
              { type: 'text-start', id: 't1' },
              { type: 'text-delta', id: 't1', delta: '你好,我是 PI' },
              { type: 'text-end', id: 't1' },
              {
                type: 'finish',
                finishReason: { unified: 'stop' as const, raw: 'stop' },
                usage: {
                  inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                  outputTokens: { total: 3, text: undefined, reasoning: undefined },
                },
              },
            ],
          }),
        }),
      }),
  }
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'pi-agent-'))
  app = await buildServer({
    dbPath: join(tmp, 'app.db'),
    assetStorage: createLocalObjectStorage(join(tmp, 'assets')),
    agentLlm: { providers: new Map([['mock', mockProvider()]]), defaultProvider: 'mock' },
  })
})
afterAll(async () => {
  await app.close()
  rmSync(tmp, { recursive: true, force: true })
})

describe('agent routes', () => {
  test('providers advertises the configured registry', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/workspaces/${WS}/agent/providers` })
    expect(res.statusCode).toBe(200)
    expect(res.json().defaultProvider).toBe('mock')
    expect(res.json().providers[0].capabilities.toolCalling).toBe(true)
  })

  test('session lifecycle: create → put/get messages → delete', async () => {
    const created = await app.inject({ method: 'POST', url: `/api/workspaces/${WS}/agent/sessions`, payload: {} })
    expect(created.statusCode).toBe(200)
    const { session } = created.json()
    const messages = [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: '你好' }] }]
    const put = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${WS}/agent/sessions/${session.id}/messages`,
      payload: { messages },
    })
    expect(put.statusCode).toBe(204)
    const got = await app.inject({ method: 'GET', url: `/api/workspaces/${WS}/agent/sessions/${session.id}/messages` })
    expect(got.json().messages).toHaveLength(1)
    const del = await app.inject({ method: 'DELETE', url: `/api/workspaces/${WS}/agent/sessions/${session.id}` })
    expect(del.statusCode).toBe(204)
    expect((await app.inject({ method: 'GET', url: `/api/workspaces/${WS}/agent/sessions/${session.id}/messages` })).statusCode).toBe(404)
  })

  test('chat streams a UI message stream over SSE', async () => {
    const created = await app.inject({ method: 'POST', url: `/api/workspaces/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${WS}/agent/chat`,
      payload: { sessionId: session.id, messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] },
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/event-stream')
    expect(res.body).toContain('data:')
    expect(res.body).toContain('你好,我是 PI')
  })

  test('chat without any provider configured replies PROVIDER_NOT_CONFIGURED', async () => {
    const bare = await buildServer({
      dbPath: join(tmp, 'bare.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets2')),
    })
    const created = await bare.inject({ method: 'POST', url: `/api/workspaces/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await bare.inject({
      method: 'POST',
      url: `/api/workspaces/${WS}/agent/chat`,
      payload: { sessionId: session.id, messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('PROVIDER_NOT_CONFIGURED')
    await bare.close()
  })
})
