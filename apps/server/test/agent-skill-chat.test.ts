import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { buildServer } from '../src/server.js'
import type { AgentLlmProvider } from '../src/agent/llm/index.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const WS = 'dreamloom'

type V3StreamPart = Awaited<ReturnType<MockLanguageModelV3['doStream']>>['stream'] extends ReadableStream<infer P> ? P : never

describe('storyboarding skill chat orchestration', () => {
  let app: FastifyInstance
  let tmp: string
  let sawVersionedSkillCatalog = false
  let sawVersionedSkillDocument = false

  function provider(): AgentLlmProvider {
    return {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () => new MockLanguageModelV3({
        doStream: async (options) => {
          const system = options.prompt.find((message) => message.role === 'system')
          if (system) sawVersionedSkillCatalog = /storyboarding \(version [^)]+\)/.test(JSON.stringify(system))
          const toolResult = options.prompt.find((message) => message.role === 'tool')
          if (toolResult) {
            const serialized = JSON.stringify(toolResult)
            sawVersionedSkillDocument = serialized.includes('storyboarding') && /"version":"[^"]+"/.test(serialized) && serialized.includes('自动分镜')
          }
          const finish = (unified: 'stop' | 'tool-calls') => ({
            type: 'finish',
            finishReason: { unified, raw: unified },
            usage: {
              inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
              outputTokens: { total: 3, text: undefined, reasoning: undefined },
            },
          }) as const
          const chunks: V3StreamPart[] = toolResult
            ? [
                { type: 'text-start', id: 't1' },
                { type: 'text-delta', id: 't1', delta: '已加载分镜技能' },
                { type: 'text-end', id: 't1' },
                finish('stop'),
              ]
            : [{ type: 'tool-call', toolCallId: 'tc1', toolName: 'load_agent_skill', input: '{"skillId":"storyboarding"}' }, finish('tool-calls')]
          return { stream: simulateReadableStream({ chunks }) }
        },
      }),
    }
  }

  beforeAll(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'pi-skill-chat-'))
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

  test('agent loads the current packaged skill through the chat tool loop', async () => {
    const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/chat`,
      payload: { sessionId: session.id, messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: '帮这场戏自动分镜' }] }] },
    })
    expect(res.statusCode).toBe(200)
    expect(res.body).toContain('load_agent_skill')
    expect(res.body).toContain('已加载分镜技能')
    expect(sawVersionedSkillCatalog).toBe(true)
    expect(sawVersionedSkillDocument).toBe(true)
  })
})
