import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import type { FastifyInstance } from 'fastify'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { buildAgentTools } from '@dreamloom/agent-runtime/agent/tools/registry'
import { TOOL_METADATA } from '@dreamloom/agent-runtime/agent/tools/metadata'
import type { AgentLlmProvider } from '@dreamloom/agent-runtime'
import { unusedAgentApi } from './fixtures/unused-agent-api.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

type V3StreamPart = Awaited<ReturnType<MockLanguageModelV3['doStream']>>['stream'] extends ReadableStream<infer P> ? P : never

const WS = 'dreamloom'

function buildTools() {
  return buildAgentTools({
    agentApi: unusedAgentApi,
    listAssets: async () => [],
    executeScript: async () => undefined,
    interactive: true,
    locale: 'zh-CN',
    attachmentContext: { sessionId: 'metadata-test', ocr: {} as never },
  })
}

describe('tool metadata', () => {
  test('every assembled tool declares valid static metadata', () => {
    const tools = buildTools()
    for (const [name, tool] of Object.entries(tools)) {
      const meta = tool.metadata as Record<string, unknown> | undefined
      expect(meta, name).toBeDefined()
      expect(meta!.impact, name).toMatch(/^(read|write)$/)
      // get_job_status 的资源由输入的 kind 决定，静态元数据无法预知。
      if (meta!.impact === 'write' && name !== 'get_job_status') expect(meta!.resource, name).toBeDefined()
    }
    // 覆盖是双向的：新增工具漏登记会失败，表里留下已删除工具也会失败。
    expect(Object.keys(TOOL_METADATA).sort()).toEqual(Object.keys(tools).sort())
  })

  test('representative classifications', () => {
    const tools = buildTools()
    expect(tools['list_characters']?.metadata).toEqual({ impact: 'read', resource: 'character' })
    expect(tools['upsert_character']?.metadata).toEqual({ impact: 'write', resource: 'character' })
    expect(tools['create_scene']?.metadata).toEqual({ impact: 'write', resource: 'scene' })
    expect(tools['read_script']?.metadata).toEqual({ impact: 'read', resource: 'script' })
    expect(tools['create_episode']?.metadata).toEqual({ impact: 'write', resource: 'episode' })
    expect(tools['update_episode']?.metadata).toEqual({ impact: 'write', resource: 'episode' })
    expect(tools['delete_episode']?.metadata).toEqual({ impact: 'write', resource: 'episode' })
    expect(tools['read_episode_outlines']?.metadata).toEqual({ impact: 'read', resource: 'episode-outline' })
    expect(tools['update_episode_outline']?.metadata).toEqual({ impact: 'write', resource: 'episode-outline' })
    expect(tools['delete_episode_outline']?.metadata).toEqual({ impact: 'write', resource: 'episode-outline' })
    expect(tools['create_video_job']?.metadata).toEqual({ impact: 'write', resource: 'video-job' })
    // get_job_status 会推进异步任务：独立成卡，不进入只读折叠组。
    expect(tools['get_job_status']?.metadata).toEqual({ impact: 'write' })
  })
})

describe('tool metadata propagation', () => {
  let app: FastifyInstance
  let tmp: string

  function provider(): AgentLlmProvider {
    return {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () =>
        new MockLanguageModelV3({
          doStream: async (options) => {
            const sawToolResult = options.prompt.some((m) => m.role === 'tool')
            const finish = (unified: 'stop' | 'tool-calls') =>
              ({
                type: 'finish',
                finishReason: { unified, raw: unified },
                usage: {
                  inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                  outputTokens: { total: 3, text: undefined, reasoning: undefined },
                },
              }) as const
            const chunks: V3StreamPart[] = sawToolResult
              ? [
                  { type: 'text-start', id: 't1' },
                  { type: 'text-delta', id: 't1', delta: '查询完成' },
                  { type: 'text-end', id: 't1' },
                  finish('stop'),
                ]
              : [{ type: 'tool-call', toolCallId: 'tc1', toolName: 'list_characters', input: '{}' }, finish('tool-calls')]
            return { stream: simulateReadableStream({ chunks }) }
          },
        }),
    }
  }

  beforeAll(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'pi-tool-meta-'))
    app = await buildServer({
      dbPath: join(tmp, 'app.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets')),
      agentLlm: { providers: new Map([['mock', provider()]]), defaultProvider: 'mock' },
    })
    await registerTestDramas(app, [WS])
  })

  afterAll(async () => {
    await app.close()
    rmSync(tmp, { recursive: true, force: true })
  })

  test('tool metadata travels on the UI stream', async () => {
    const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/chat`,
      payload: {
        sessionId: session.id,
        messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: '有哪些角色?' }] }],
      },
    })
    expect(res.statusCode).toBe(200)
    expect(res.body).toContain('"toolMetadata"')
    expect(res.body).toContain('"impact":"read"')
    expect(res.body).toContain('"resource":"character"')
  })
})
