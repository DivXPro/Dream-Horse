import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { buildServer } from '../src/server.js'
import type { AgentLlmProvider } from '@dreamloom/agent-runtime'
import { loadAgentSkillDocument } from '@dreamloom/agent-runtime/agent/skills'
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
  const firstSteps: { system: string; requiredShotFields: string[]; shotDescription: unknown }[] = []

  function provider(): AgentLlmProvider {
    return {
      id: 'mock',
      capabilities: { models: ['mock-1'], toolCalling: true },
      model: () => new MockLanguageModelV3({
        doStream: async (options) => {
          const system = options.prompt.find((message) => message.role === 'system')
          if (system) {
            const serialized = JSON.stringify(system)
            sawVersionedSkillCatalog = /production-storyboarding \(version [^)]+\)/.test(serialized)
            sawProductionSkillInstruction = /制片胶片和分镜[^\n]+?load_agent_skill[^。]+`production-storyboarding`/u.test(system.content)
          }
          const userIndex = options.prompt.map((message) => message.role).lastIndexOf('user')
          const isProductionRequest = JSON.stringify(options.prompt[userIndex]).includes('写制片分镜提示词')
          const toolResults = options.prompt.slice(userIndex + 1).filter((message) => message.role === 'tool')
          if (system && !toolResults.length) {
            const writeShots = options.tools?.find((entry) => entry.name === 'create_storyboard_shots')
            const shotList = writeShots?.type === 'function' && writeShots.inputSchema.properties?.shots
            const shot = typeof shotList === 'object' && shotList.items
            const requiredShotFields = shot && !Array.isArray(shot) && typeof shot === 'object' ? shot.required ?? [] : []
            const shotDescription = shot && !Array.isArray(shot) && typeof shot === 'object'
              ? shot.properties?.description
              : undefined
            firstSteps.push({ system: system.content, requiredShotFields, shotDescription })
          }
          if (toolResults.length === 1) {
            const serialized = JSON.stringify(toolResults[0])
            sawVersionedSkillDocument = serialized.includes('"skillId":"production-storyboarding"')
              && /"version":"[^"]+"/.test(serialized)
              && serialized.includes('逐字对白')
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
          const chunks: V3StreamPart[] = !isProductionRequest || toolResults.length === 2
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
                input: JSON.stringify({ skillId: 'production-storyboarding', path: skillPath }),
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
    expect(firstSteps.at(-1)?.system).not.toContain('# 剧本分镜板')
  })

  test('preloads visual screenplay guidance and lighting only on the automatic storyboard turn', async () => {
    const url = `/api/dramas/${WS}/agent`
    const { session } = (await app.inject({ method: 'POST', url: `${url}/sessions`, payload: {} })).json()
    const context = {
      type: 'data-resource-ref',
      data: {
        role: 'context', groupId: 'auto-storyboard:scene_1',
        ref: { v: 1, kind: 'storyboard', id: 'scene_1', sceneId: 'scene_1', episodeId: 'episode_1', snapshot: { label: '分镜板' } },
      },
    }
    const guide = loadAgentSkillDocument('storyboarding', 'references/lighting.md').content
    for (const [id, parts, shouldLoad] of [
      ['auto', [{ type: 'text', text: 'Auto storyboard' }, context], true],
      ['followup', [{ type: 'text', text: '列出角色' }], false],
    ] as const) {
      const start = firstSteps.length
      const response = await app.inject({
        method: 'POST', url: `${url}/chat`,
        payload: { sessionId: session.id, messages: [{ id, role: 'user', parts }] },
      })
      expect(response.statusCode).toBe(200)
      expect(firstSteps).toHaveLength(start + 1)
      const firstStep = firstSteps[start]!
      expect(firstStep.system.includes(guide)).toBe(shouldLoad)
      expect(firstStep.system.includes('# 剧本分镜板')).toBe(shouldLoad)
      expect(firstStep.system).not.toContain('## 制片分镜的表演提示词')
      expect(firstStep.shotDescription).toMatchObject({ description: expect.stringContaining('对白只概述') })
      for (const field of ['continuity', 'lightPath']) {
        expect(firstStep.requiredShotFields.includes(field)).toBe(shouldLoad)
      }
    }
  })
})
