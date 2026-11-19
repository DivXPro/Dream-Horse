import { describe, expect, test } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll } from 'vitest'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { buildAgentTools } from '../src/agent/tools/registry.js'
import type { AgentLlmProvider } from '../src/agent/llm/index.js'
import { unusedAgentApi } from './fixtures/unused-agent-api.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

// chunk type of the mock's doStream result, derived from MockLanguageModelV3
// itself (ai v7 does not re-export LanguageModelV3StreamPart)
type V3StreamPart = Awaited<ReturnType<MockLanguageModelV3['doStream']>>['stream'] extends ReadableStream<infer P> ? P : never

const WS = 'dreamloom'

describe('script tool declarations', () => {
  test('client script tools are declared without execute (client-executed)', () => {
    const tools = buildAgentTools({
      dramaId: WS,
      db: undefined as never,
      storage: undefined as never,
      imageGen: { providers: new Map() },
      videoGen: { providers: new Map() },
      agentApi: unusedAgentApi,
      locale: 'zh-CN',
    })
    for (const name of ['read_script', 'create_scene', 'append_blocks', 'update_block', 'update_block_range', 'delete_block', 'create_character_cue', 'set_scene_omitted', 'move_block', 'get_shots_by_scene', 'create_storyboard_shots', 'create_production_shots', 'update_storyboard_shot', 'delete_storyboard_shot', 'delete_storyboard_shots']) {
      expect(tools[name], name).toBeDefined()
      expect(tools[name]?.execute, `${name} must be client-executed`).toBeUndefined()
    }
  })

  test('storyboard writing tools require plot-driven cast and background people', () => {
    const tools = buildAgentTools({
      dramaId: WS,
      db: undefined as never,
      storage: undefined as never,
      imageGen: { providers: new Map() },
      videoGen: { providers: new Map() },
      agentApi: unusedAgentApi,
      locale: 'zh-CN',
    })
    for (const name of ['create_storyboard_shots', 'create_production_shots', 'update_storyboard_shot']) {
      expect(tools[name]?.description, name).toContain('主要角色')
      expect(tools[name]?.description, name).toContain('背景角色')
      expect(tools[name]?.description, name).toContain('剧情、布景和时间')
      expect(tools[name]?.description, name).toContain('无人')
    }
  })
})

describe('chat tool orchestration', () => {
  let app: FastifyInstance
  let tmp: string

  // First LLM call → tool-call list_characters; second call (with the tool
  // result in the prompt) → plain text. Verifies the server-side tool loop.
  function orchestratingProvider(): AgentLlmProvider {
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
    tmp = mkdtempSync(join(tmpdir(), 'pi-orch-'))
    app = await buildServer({
      dbPath: join(tmp, 'app.db'),
      assetStorage: createLocalObjectStorage(join(tmp, 'assets')),
      agentLlm: { providers: new Map([['mock', orchestratingProvider()]]), defaultProvider: 'mock' },
    })
    await registerTestDramas(app, [WS])
  })
  afterAll(async () => {
    await app.close()
    rmSync(tmp, { recursive: true, force: true })
  })

  test('server tool executes inside the loop and final text streams', async () => {
    const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/chat`,
      payload: { sessionId: session.id, messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: '有哪些角色?' }] }] },
    })
    expect(res.statusCode).toBe(200)
    expect(res.body).toContain('list_characters')
    expect(res.body).toContain('查询完成')
  })
})
