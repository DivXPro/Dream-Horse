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
import { registerTestWorkspaces } from './fixtures/register-workspaces.js'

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
  await registerTestWorkspaces(app, [WS])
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

  test('put messages accepts a body over the 1 MiB Fastify default', async () => {
    // Long sessions re-send the whole transcript: >1 MiB must not 413.
    const created = await app.inject({ method: 'POST', url: `/api/workspaces/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const longText = '长文本'.repeat(600 * 1024) // ~1.8 MiB, well under the 10 MiB cap
    const put = await app.inject({
      method: 'PUT',
      url: `/api/workspaces/${WS}/agent/sessions/${session.id}/messages`,
      payload: { messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: longText }] }] },
    })
    expect(put.statusCode).toBe(204)
    const got = await app.inject({ method: 'GET', url: `/api/workspaces/${WS}/agent/sessions/${session.id}/messages` })
    expect(got.json().messages[0].parts[0].text).toBe(longText)
    await app.inject({ method: 'DELETE', url: `/api/workspaces/${WS}/agent/sessions/${session.id}` })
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

  test('chat merges the client-sent context into the system prompt', async () => {
    let capturedSystem = ''
    const capturing: AgentLlmProvider = {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () =>
        new MockLanguageModelV3({
          doStream: async (options) => {
            const content: unknown = options.prompt.find((m) => m.role === 'system')?.content
            capturedSystem =
              typeof content === 'string'
                ? content
                : Array.isArray(content)
                  ? content.map((p) => (p as { text?: string }).text ?? '').join('')
                  : ''
            return {
              stream: simulateReadableStream({
                chunks: [
                  { type: 'text-start', id: 't1' },
                  { type: 'text-delta', id: 't1', delta: 'ok' },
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
            }
          },
        }),
    }
    const local = await buildServer({
      dbPath: join(tmp, 'ctx.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets-ctx')),
      agentLlm: { providers: new Map([['mock', capturing]]), defaultProvider: 'mock' },
    })
    await registerTestWorkspaces(local, [WS])
    try {
      const created = await local.inject({ method: 'POST', url: `/api/workspaces/${WS}/agent/sessions`, payload: {} })
      const { session } = created.json()
      const messages = [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }]

      const withCtx = await local.inject({
        method: 'POST',
        url: `/api/workspaces/${WS}/agent/chat`,
        payload: { sessionId: session.id, messages, context: '用户正在「写作」视图,编辑剧本《暗河》' },
      })
      expect(withCtx.statusCode).toBe(200)
      expect(capturedSystem).toContain('用户当前状态')
      expect(capturedSystem).toContain('《暗河》')
      expect(capturedSystem).toContain('系统操作指南') // 技能文档仍在

      const withoutCtx = await local.inject({
        method: 'POST',
        url: `/api/workspaces/${WS}/agent/chat`,
        payload: { sessionId: session.id, messages },
      })
      expect(withoutCtx.statusCode).toBe(200)
      expect(capturedSystem).not.toContain('用户当前状态')

      const badCtx = await local.inject({
        method: 'POST',
        url: `/api/workspaces/${WS}/agent/chat`,
        payload: { sessionId: session.id, messages, context: 123 },
      })
      expect(badCtx.statusCode).toBe(400)
    } finally {
      await local.close()
    }
  })

  test('chat without any provider configured replies PROVIDER_NOT_CONFIGURED', async () => {
    const bare = await buildServer({
      dbPath: join(tmp, 'bare.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets2')),
    })
    await registerTestWorkspaces(bare, [WS])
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

  test('client script tool call streams as tool-input-available without server execution', async () => {
    // The LLM asks for read_script: it has no `execute`, so the server must
    // pass the tool call through to the client as an input-available part —
    // no tool output may be produced server-side.
    const clientToolProvider = (): AgentLlmProvider => ({
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () =>
        new MockLanguageModelV3({
          doStream: async () => ({
            stream: simulateReadableStream({
              chunks: [
                {
                  type: 'tool-call',
                  toolCallId: 'tc-read-1',
                  toolName: 'read_script',
                  input: '{"episodeId":"episode_001"}',
                },
                {
                  type: 'finish',
                  finishReason: { unified: 'tool-calls' as const, raw: 'tool-calls' },
                  usage: {
                    inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                    outputTokens: { total: 3, text: undefined, reasoning: undefined },
                  },
                },
              ],
            }),
          }),
        }),
    })
    const app2 = await buildServer({
      dbPath: join(tmp, 'client-tool.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets3')),
      agentLlm: { providers: new Map([['mock', clientToolProvider()]]), defaultProvider: 'mock' },
    })
    await registerTestWorkspaces(app2, [WS])
    const created = await app2.inject({ method: 'POST', url: `/api/workspaces/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await app2.inject({
      method: 'POST',
      url: `/api/workspaces/${WS}/agent/chat`,
      payload: { sessionId: session.id, messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: '读一下剧本' }] }] },
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/event-stream')
    expect(res.body).toContain('tool-input-available')
    expect(res.body).toContain('read_script')
    expect(res.body).not.toContain('tool-output')
    expect(res.body).not.toContain('output-available')
    await app2.close()
  })
})
