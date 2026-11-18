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
import { registerTestDramas } from './fixtures/register-dramas.js'

const WS = 'dreamloom'
let app: FastifyInstance
let tmp: string

function mockProvider(): AgentLlmProvider {
  return {
    id: 'mock',
    capabilities: { models: ['mock-1'], toolCalling: true },
    model: () =>
      new MockLanguageModelV3({
        doGenerate: async () => ({
          content: [{ type: 'text', text: '第二集自动分镜' }],
          finishReason: { unified: 'stop' as const, raw: 'stop' },
          usage: {
            inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
            outputTokens: { total: 6, text: undefined, reasoning: undefined },
          },
          warnings: [],
        }),
        doStream: async () => ({
          stream: simulateReadableStream({
            chunks: [
              { type: 'text-start', id: 't1' },
              { type: 'text-delta', id: 't1', delta: '你好,我是 Dream Loom（织梦机）' },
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
  await registerTestDramas(app, [WS])
})
afterAll(async () => {
  await app.close()
  rmSync(tmp, { recursive: true, force: true })
})

describe('agent routes', () => {
  test('providers advertises the configured registry', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/dramas/${WS}/agent/providers` })
    expect(res.statusCode).toBe(200)
    expect(res.json().defaultProvider).toBe('mock')
    expect(res.json().providers[0].capabilities.toolCalling).toBe(true)
  })

  test('session lifecycle: create → put/get messages → rename/pin/archive', async () => {
    const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    expect(created.statusCode).toBe(200)
    const { session } = created.json()
    const messages = [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: '你好' }] }]
    const put = await app.inject({
      method: 'PUT',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}/messages`,
      payload: { messages },
    })
    expect(put.statusCode).toBe(204)
    const got = await app.inject({ method: 'GET', url: `/api/dramas/${WS}/agent/sessions/${session.id}/messages` })
    expect(got.json().messages).toHaveLength(1)
    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}`,
      payload: { title: '  重命名后的会话  ', pinned: true },
    })
    expect(renamed.statusCode).toBe(200)
    expect(renamed.json().session).toMatchObject({
      title: '重命名后的会话',
      pinnedAt: expect.any(Number),
      archivedAt: null,
    })
    const archived = await app.inject({
      method: 'PATCH',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}`,
      payload: { archived: true },
    })
    expect(archived.json().session.archivedAt).toEqual(expect.any(Number))
    const unarchived = await app.inject({
      method: 'PATCH',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}`,
      payload: { archived: false },
    })
    expect(unarchived.json().session.archivedAt).toBeNull()
    const rejected = await app.inject({
      method: 'PATCH',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}`,
      payload: { title: '   ' },
    })
    expect(rejected.statusCode).toBe(400)
  })

  test('put messages accepts a body over the 1 MiB Fastify default', async () => {
    // Long sessions re-send the whole transcript: >1 MiB must not 413.
    const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const longText = '长文本'.repeat(600 * 1024) // ~1.8 MiB, well under the 10 MiB cap
    const put = await app.inject({
      method: 'PUT',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}/messages`,
      payload: { messages: [{ id: 'long-1', role: 'user', parts: [{ type: 'text', text: longText }] }] },
    })
    expect(put.statusCode).toBe(204)
    const got = await app.inject({ method: 'GET', url: `/api/dramas/${WS}/agent/sessions/${session.id}/messages` })
    expect(got.json().messages[0].parts[0].text).toBe(longText)
  })

  test('session title endpoint summarizes the conversation with the provider', async () => {
    const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    await app.inject({
      method: 'PUT',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}/messages`,
      payload: {
        messages: [
          { id: 'title-m1', role: 'user', parts: [{ type: 'text', text: '帮我把第二集自动分镜' }] },
          { id: 'title-m2', role: 'assistant', parts: [{ type: 'text', text: '好的,我先读一下剧本。' }] },
        ],
      },
    })
    const titled = await app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/sessions/${session.id}/title`,
    })
    expect(titled.statusCode).toBe(200)
    expect(titled.json().session.title).toBe('第二集自动分镜')
    const listed = await app.inject({ method: 'GET', url: `/api/dramas/${WS}/agent/sessions` })
    expect(listed.json().sessions.find((item: { id: string }) => item.id === session.id).title).toBe(
      '第二集自动分镜',
    )
  })

  test('chat streams a UI message stream over SSE', async () => {
    const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/chat`,
      payload: { sessionId: session.id, messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] },
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/event-stream')
    expect(res.body).toContain('data:')
    expect(res.body).toContain('你好,我是 Dream Loom（织梦机）')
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
    await registerTestDramas(local, [WS])
    try {
      const created = await local.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
      const { session } = created.json()
      const messages = [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }]

      const withCtx = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: {
          sessionId: session.id,
          messages,
          context: '用户正在「写作」视图,编辑剧本《暗河》',
          contentLanguage: 'en',
        },
      })
      expect(withCtx.statusCode).toBe(200)
      expect(capturedSystem).toContain('用户当前状态')
      expect(capturedSystem).toContain('《暗河》')
      expect(capturedSystem).toContain('系统操作指南') // 技能文档仍在
      expect(capturedSystem).toContain('创作内容语言')
      expect(capturedSystem).toContain('英文（English）')

      const withoutCtx = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: { sessionId: session.id, messages },
      })
      expect(withoutCtx.statusCode).toBe(200)
      expect(capturedSystem).not.toContain('用户当前状态')
      expect(capturedSystem).not.toContain('创作内容语言')

      const badCtx = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: { sessionId: session.id, messages, context: 123 },
      })
      expect(badCtx.statusCode).toBe(400)

      const badLanguage = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: { sessionId: session.id, messages, contentLanguage: 'fr' },
      })
      expect(badLanguage.statusCode).toBe(400)
    } finally {
      await local.close()
    }
  })

  test('chat builds an English system prompt when Accept-Language requests en', async () => {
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
      dbPath: join(tmp, 'locale.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets-locale')),
      agentLlm: { providers: new Map([['mock', capturing]]), defaultProvider: 'mock' },
    })
    await registerTestDramas(local, [WS])
    try {
      const created = await local.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
      const { session } = created.json()
      const messages = [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }]

      const en = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        headers: { 'accept-language': 'en-US' },
        payload: { sessionId: session.id, messages, context: 'User is editing screenplay 《暗河》 in the writing view' },
      })
      expect(en.statusCode).toBe(200)
      expect(capturedSystem).toContain('Current user state')
      expect(capturedSystem).not.toContain('用户当前状态')

      const zh = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: { sessionId: session.id, messages, context: '用户正在「写作」视图' },
      })
      expect(zh.statusCode).toBe(200)
      expect(capturedSystem).toContain('用户当前状态')
      expect(capturedSystem).not.toContain('Current user state')
    } finally {
      await local.close()
    }
  })

  test('chat restores references from earlier message metadata for follow-up prompts', async () => {
    let capturedPrompt: unknown[] = []
    const capturing: AgentLlmProvider = {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () =>
        new MockLanguageModelV3({
          doStream: async (options) => {
            capturedPrompt = options.prompt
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
      dbPath: join(tmp, 'references.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets-references')),
      agentLlm: { providers: new Map([['mock', capturing]]), defaultProvider: 'mock' },
    })
    await registerTestDramas(local, [WS])
    try {
      const created = await local.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
      const { session } = created.json()
      const res = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: {
          sessionId: session.id,
          messages: [
            {
              id: 'm1',
              role: 'user',
              parts: [{ type: 'text', text: '调整氛围' }],
              metadata: {
                references: [{
                  type: 'production-node',
                  nodeType: 'location',
                  label: '旧货码头',
                  entityId: 'location_001',
                  episodeId: 'episode_001',
                  sceneId: 'scene_001',
                  rollId: 'roll_001',
                }],
              },
            },
            { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: '已调整' }] },
            { id: 'm2', role: 'user', parts: [{ type: 'text', text: '再暗一点' }] },
          ],
        },
      })
      expect(res.statusCode).toBe(200)
      const serialized = JSON.stringify(capturedPrompt)
      expect(serialized).toContain('旧货码头')
      expect(serialized).toContain('location_001')
      expect(serialized).toContain('roll_001')
      const users = capturedPrompt.filter((message) => (message as { role?: string }).role === 'user')
      expect(JSON.stringify(users.at(-1))).toContain('再暗一点')
      expect(JSON.stringify(users.at(-1))).not.toContain('location_001')
    } finally {
      await local.close()
    }
  })

  test('chat hands selection anchors to the model as text', async () => {
    let capturedPrompt = ''
    const capturing: AgentLlmProvider = {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () =>
        new MockLanguageModelV3({
          doStream: async (options) => {
            capturedPrompt = JSON.stringify(options.prompt)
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
      dbPath: join(tmp, 'selection.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets-selection')),
      agentLlm: { providers: new Map([['mock', capturing]]), defaultProvider: 'mock' },
    })
    await registerTestDramas(local, [WS])
    try {
      const created = await local.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
      const { session } = created.json()
      const res = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: {
          sessionId: session.id,
          messages: [
            {
              id: 'm1',
              role: 'user',
              parts: [
                { type: 'text', text: '让这句话更克制\n\n选中内容:\n「雨水」' },
                {
                  type: 'data-selection',
                  data: {
                    episodeId: 'episode_001',
                    anchors: [{ blockId: 'block_002', from: 0, to: 2 }],
                    preview: '雨水',
                  },
                },
              ],
            },
          ],
        },
      })
      expect(res.statusCode).toBe(200)
      // The data part itself never reaches the model; the anchors ride in a text
      // part instead, so the quote-only fallback is no longer all it sees.
      expect(capturedPrompt).toContain('选区引用: episodeId=episode_001, blockId=block_002, chars 0-2, 原文「雨水」')
    } finally {
      await local.close()
    }
  })

  test('chat without any provider configured replies PROVIDER_NOT_CONFIGURED', async () => {
    const bare = await buildServer({
      dbPath: join(tmp, 'bare.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets2')),
    })
    await registerTestDramas(bare, [WS])
    const created = await bare.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await bare.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/chat`,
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
    await registerTestDramas(app2, [WS])
    const created = await app2.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await app2.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/chat`,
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

  test('chat rejects an invisible session before streaming, even text-only', async () => {
    // Session ownership is enforced before tools run and before the SSE
    // hijack — a bogus sessionId must not reach the model or the stream.
    const res = await app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/chat`,
      payload: { sessionId: 'pisession_missing', messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] },
    })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('SESSION_NOT_FOUND')
    expect(res.headers['content-type']).not.toContain('text/event-stream')
  })

  test('chat resolves session attachments into the model prompt', async () => {
    let capturedPrompt = ''
    const capturing: AgentLlmProvider = {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () =>
        new MockLanguageModelV3({
          doStream: async (options) => {
            capturedPrompt = JSON.stringify(options.prompt)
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
      dbPath: join(tmp, 'attachments.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets-attachments')),
      agentLlm: { providers: new Map([['mock', capturing]]), defaultProvider: 'mock' },
    })
    await registerTestDramas(local, [WS])
    try {
      const created = await local.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
      const { session } = created.json()
      const boundary = '----dreamloom-attachment-boundary'
      const bytes = Buffer.from('你好,世界')
      const multipart = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\n` +
            `Content-Disposition: form-data; name="file"; filename="note.txt"\r\n` +
            `Content-Type: text/plain\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ])
      const uploaded = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/sessions/${session.id}/attachments`,
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
        payload: multipart,
      })
      expect(uploaded.statusCode).toBe(201)
      const { attachment } = uploaded.json()

      const res = await local.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/agent/chat`,
        payload: {
          sessionId: session.id,
          messages: [{ id: 'm1', role: 'user', parts: [{ type: 'file', url: attachment.downloadUrl, mediaType: 'text/plain', filename: 'note.txt' }] }],
        },
      })
      expect(res.statusCode).toBe(200)
      expect(res.headers['content-type']).toContain('text/event-stream')
      // The reference is resolved server-side: the model sees the inlined
      // text, never the app URL (which would 404/401 at the provider).
      expect(capturedPrompt).toContain('你好,世界')
      expect(capturedPrompt).not.toContain(attachment.downloadUrl)
    } finally {
      await local.close()
    }
  })

  test('chat maps attachment resolution errors before the SSE hijack', async () => {
    const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/chat`,
      payload: {
        sessionId: session.id,
        messages: [{ id: 'm1', role: 'user', parts: [{ type: 'file', url: 'https://example.com/a.png', mediaType: 'image/png' }] }],
      },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_ATTACHMENT_URL')
    expect(res.headers['content-type']).not.toContain('text/event-stream')
  })
})
