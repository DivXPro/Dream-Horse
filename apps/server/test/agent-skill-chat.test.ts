import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { buildServer } from '../src/server.js'
import type { AgentLlmProvider } from '@dreamloom/agent-runtime'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const WS = 'dreamloom'

type V3StreamPart = Awaited<ReturnType<MockLanguageModelV3['doStream']>>['stream'] extends ReadableStream<infer P> ? P : never

describe('storyboarding skill chat orchestration', () => {
  let app: FastifyInstance
  let tmp: string
  let sawVersionedSkillCatalog = false
  let sawVersionedSkillDocument = false
  let sawProductionSkillInstruction = false
  let sawProductionPerformanceGuidance = false
  let sawActingReference = false

  function provider(): AgentLlmProvider {
    return {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () => new MockLanguageModelV3({
        doStream: async (options) => {
          const system = options.prompt.find((message) => message.role === 'system')
          if (system) {
            const serialized = JSON.stringify(system)
            sawVersionedSkillCatalog = /storyboarding \(version [^)]+\)/.test(serialized)
            sawProductionSkillInstruction = /制片胶片分镜[^\n]+?load_agent_skill[^。]+storyboarding/u.test(system.content)
          }
          const toolResults = options.prompt.filter((message) => message.role === 'tool')
          if (toolResults.length === 1) {
            const serialized = JSON.stringify(toolResults[0])
            sawVersionedSkillDocument = serialized.includes('storyboarding') && /"version":"[^"]+"/.test(serialized) && serialized.includes('自动分镜')
            sawProductionPerformanceGuidance = serialized.includes('## 制片分镜的表演提示词')
          }
          if (toolResults.length === 2) {
            const serialized = JSON.stringify(toolResults[1])
            sawActingReference = serialized.includes('"path":"references/acting-performance.md"')
              && serialized.includes('# 制片分镜表演写法')
              && serialized.includes('## 台词怎么说')
          }
          const finish = (unified: 'stop' | 'tool-calls') => ({
            type: 'finish',
            finishReason: { unified, raw: unified },
            usage: {
              inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
              outputTokens: { total: 3, text: undefined, reasoning: undefined },
            },
          }) as const
          const skillPath = toolResults.length === 1 ? 'references/acting-performance.md' : undefined
          const chunks: V3StreamPart[] = toolResults.length === 2
            ? [
                { type: 'text-start', id: 't1' },
                { type: 'text-delta', id: 't1', delta: '已加载分镜技能' },
                { type: 'text-end', id: 't1' },
                finish('stop'),
              ]
            : [{
                type: 'tool-call',
                toolCallId: `tc${toolResults.length + 1}`,
                toolName: 'load_agent_skill',
                input: JSON.stringify({ skillId: 'storyboarding', path: skillPath }),
              }, finish('tool-calls')]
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

  test('production storyboard chat supplies the packaged performance guidance to the model', async () => {
    const created = await app.inject({ method: 'POST', url: `/api/dramas/${WS}/agent/sessions`, payload: {} })
    const { session } = created.json()
    const res = await app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/agent/chat`,
      payload: { sessionId: session.id, messages: [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: '帮当前胶片写制片分镜提示词，重点表现听完对手台词后的迟疑' }] }] },
    })
    expect(res.statusCode).toBe(200)
    expect(res.body).toContain('load_agent_skill')
    expect(res.body).toContain('已加载分镜技能')
    expect(sawVersionedSkillCatalog).toBe(true)
    expect(sawVersionedSkillDocument).toBe(true)
    expect(sawProductionSkillInstruction).toBe(true)
    expect(sawProductionPerformanceGuidance).toBe(true)
    expect(sawActingReference).toBe(true)
  })
})
