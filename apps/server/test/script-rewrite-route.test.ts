import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { simulateReadableStream } from 'ai'
import { MockLanguageModelV3 } from 'ai/test'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import type { AgentLlmProvider } from '@dreamloom/agent-runtime'
import { AGENT_LOCALES } from '@dreamloom/agent-runtime/i18n/locale'
import {
  REWRITE_ACTIONS,
  actionInstruction,
  buildRewriteSystemPrompt,
} from '@dreamloom/agent-runtime/agent/prompts/rewrite'
import { registerTestDramas } from './fixtures/register-dramas.js'

const WS = 'dreamloom'
const REWRITTEN = '她把杯子放下,指节抵着桌沿。\n\n林晚:别走。'

let app: FastifyInstance
let unconfigured: FastifyInstance
let tmp: string

const captured = { system: '', prompt: '' }

/** Text of the first message with `role`, flattened from string or text parts. */
function messageText(messages: readonly { role: string; content: unknown }[], role: string): string {
  const message = messages.find((m) => m.role === role)
  if (message === undefined) return ''
  const content = message.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part: unknown) =>
      typeof part === 'object' && part !== null && 'text' in part && typeof part.text === 'string'
        ? part.text
        : '',
    )
    .join('')
}

function recordingProvider(): AgentLlmProvider {
  return {
    id: 'mock',
    capabilities: { models: ['mock-1'], toolCalling: false },
    model: () =>
      new MockLanguageModelV3({
        doStream: async (options) => {
          captured.system = messageText(options.prompt, 'system')
          captured.prompt = messageText(options.prompt, 'user')
          return {
            stream: simulateReadableStream({
              chunks: [
                { type: 'text-start', id: 't1' },
                { type: 'text-delta', id: 't1', delta: REWRITTEN },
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
}

const FINISH_CHUNK = {
  type: 'finish' as const,
  finishReason: { unified: 'stop' as const, raw: 'stop' },
  usage: {
    inputTokens: { total: 3, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 3, text: undefined, reasoning: undefined },
  },
}

/** Streams the fragment in several deltas: the response body must be their concatenation. */
function multiDeltaProvider(deltas: string[]): AgentLlmProvider {
  return {
    id: 'mock',
    capabilities: { models: ['mock-1'], toolCalling: false },
    model: () =>
      new MockLanguageModelV3({
        doStream: async () => ({
          stream: simulateReadableStream({
            chunks: [
              { type: 'text-start', id: 't1' },
              ...deltas.map((delta) => ({ type: 'text-delta' as const, id: 't1', delta })),
              { type: 'text-end', id: 't1' },
              FINISH_CHUNK,
            ],
          }),
        }),
      }),
  }
}

/** Fails after the first token, the way an upstream connection reset mid-stream does. */
function midStreamErrorProvider(): AgentLlmProvider {
  return {
    id: 'mock',
    capabilities: { models: ['mock-1'], toolCalling: false },
    model: () =>
      new MockLanguageModelV3({
        doStream: async () => ({
          stream: simulateReadableStream({
            chunks: [
              { type: 'text-start', id: 't1' },
              { type: 'text-delta', id: 't1', delta: '她把杯子放下,' },
              { type: 'error', error: new Error('provider 429 rate limited') },
            ],
          }),
        }),
      }),
  }
}

/** Fails before a single part is streamed: 401, context length exceeded, … */
function failingProvider(message: string): AgentLlmProvider {
  return {
    id: 'mock',
    capabilities: { models: ['mock-1'], toolCalling: false },
    model: () =>
      new MockLanguageModelV3({
        doStream: async () => {
          throw new Error(message)
        },
      }),
  }
}

/** Finishes cleanly but produces no text at all (empty completion / content filter). */
function emptyProvider(): AgentLlmProvider {
  return {
    id: 'mock',
    capabilities: { models: ['mock-1'], toolCalling: false },
    model: () =>
      new MockLanguageModelV3({
        doStream: async () => ({
          stream: simulateReadableStream({
            chunks: [{ type: 'text-start', id: 't1' }, { type: 'text-end', id: 't1' }, FINISH_CHUNK],
          }),
        }),
      }),
  }
}

function rewriteBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    action: 'polish',
    instruction: '更克制一点',
    locale: 'zh-CN',
    selection: {
      text: '林晚:你走吧。',
      blockType: 'dialogue',
      prefix: '她把杯子放下,',
      suffix: '陈默没有回答。',
    },
    context: {
      episodeTitle: '第一集',
      sceneHeading: '内景 咖啡馆 夜',
      prevBlocks: ['林晚把杯子推到一边。'],
      nextBlocks: ['陈默看着她。'],
      characters: [{ name: '林晚', description: '女主角' }],
    },
    ...overrides,
  }
}

function rewrite(
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
  target: FastifyInstance = app,
) {
  return target.inject({ method: 'POST', url: `/api/dramas/${WS}/script/rewrite`, payload: body, headers })
}

/** A server whose only provider is the one under test, torn down with the test. */
async function withProvider(
  name: string,
  provider: AgentLlmProvider,
  run: (instance: FastifyInstance) => Promise<void>,
): Promise<void> {
  const dir = join(tmp, name)
  mkdirSync(dir, { recursive: true })
  const instance = await buildServer({
    dbPath: join(dir, 'app.db'),
    assetStorage: createLocalObjectStorage(join(dir, 'assets')),
    agentLlm: { providers: new Map([['mock', provider]]), defaultProvider: 'mock' },
  })
  await registerTestDramas(instance, [WS])
  // 失败路径故意打日志,断言失败时才需要看到它们。
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await run(instance)
  } finally {
    consoleError.mockRestore()
    await instance.close()
  }
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'pi-rewrite-'))
  app = await buildServer({
    dbPath: join(tmp, 'app.db'),
    assetStorage: createLocalObjectStorage(join(tmp, 'assets')),
    agentLlm: { providers: new Map([['mock', recordingProvider()]]), defaultProvider: 'mock' },
  })
  unconfigured = await buildServer({
    dbPath: join(tmp, 'empty.db'),
    assetStorage: createLocalObjectStorage(join(tmp, 'assets-empty')),
  })
  await registerTestDramas(app, [WS])
  await registerTestDramas(unconfigured, [WS])
})

afterAll(async () => {
  await app.close()
  await unconfigured.close()
  rmSync(tmp, { recursive: true, force: true })
})

describe('rewrite prompt', () => {
  test('keeps @mentions verbatim and forbids explanations', () => {
    const zh = buildRewriteSystemPrompt('zh-CN')
    expect(zh).toContain('@人名')
    expect(zh).toContain('只输出改写后的片段')
    expect(zh).toContain('不要复述、包含或改写选区前后文')
    expect(zh).toContain('不得新增情节')
    expect(zh).toContain('与选区内原文使用同一种语言')
    const en = buildRewriteSystemPrompt('en')
    expect(en).toContain('Output only the rewritten fragment')
    expect(en).toContain('same language as the selected text')
  })

  test('every locale has its own system prompt carrying the mention rule', () => {
    const prompts = AGENT_LOCALES.map((locale) => buildRewriteSystemPrompt(locale))
    // CJK prompts are short by character count; the floor only catches truncation.
    for (const prompt of prompts) {
      expect(prompt.length).toBeGreaterThan(100)
      expect(prompt).toContain('@')
    }
    expect(new Set(prompts).size).toBe(AGENT_LOCALES.length)
  })

  test('every action has an instruction in every locale, with custom as fallback', () => {
    for (const locale of AGENT_LOCALES) {
      const custom = actionInstruction(locale, 'custom')
      expect(custom.length).toBeGreaterThan(5)
      const perAction = REWRITE_ACTIONS.map((action) => actionInstruction(locale, action))
      for (const instruction of perAction) expect(instruction.length).toBeGreaterThan(5)
      expect(new Set(perAction).size).toBe(REWRITE_ACTIONS.length)
      expect(actionInstruction(locale, 'not-an-action')).toBe(custom)
    }
  })
})

describe('POST /api/dramas/:dramaId/script/rewrite', () => {
  test('streams only the rewritten fragment as plain text', async () => {
    const res = await rewrite(rewriteBody())
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('text/plain; charset=utf-8')
    expect(res.body).toBe(REWRITTEN)

    expect(captured.system).toContain('只输出改写后的片段')
    expect(captured.prompt).toContain(actionInstruction('zh-CN', 'polish'))
    expect(captured.prompt).toContain('更克制一点')
    expect(captured.prompt).toContain('林晚:你走吧。')
    expect(captured.prompt).toContain('内景 咖啡馆 夜')
    expect(captured.prompt).toContain('第一集')
    expect(captured.prompt).toContain('林晚:女主角')
    expect(captured.prompt).toContain('林晚把杯子推到一边。')
    expect(captured.prompt).toContain('陈默看着她。')
    expect(captured.prompt).toContain('选区前文(只用于衔接,绝不能出现在输出中)')
    expect(captured.prompt).toContain('她把杯子放下,')
    expect(captured.prompt).toContain('选区后文(只用于衔接,绝不能出现在输出中)')
    expect(captured.prompt).toContain('陈默没有回答。')
  })

  test('concatenates every text delta and ends cleanly', async () => {
    const deltas = ['她把杯子放下,', '指节抵着桌沿。\n\n', '林晚:别走。']
    await withProvider('multi-delta', multiDeltaProvider(deltas), async (instance) => {
      const res = await rewrite(rewriteBody(), {}, instance)
      expect(res.statusCode).toBe(200)
      expect(res.headers['content-type']).toBe('text/plain; charset=utf-8')
      expect(res.body).toBe(REWRITTEN)
    })
  })

  test('a mid-stream provider error aborts the response instead of ending cleanly', async () => {
    await withProvider('mid-stream-error', midStreamErrorProvider(), async (instance) => {
      // 断连在 inject 里表现为 rejected:客户端拿到连接错误,不会把半截文本当成功。
      await expect(rewrite(rewriteBody(), {}, instance)).rejects.toThrow('429 rate limited')
    })
  })

  test('a provider that fails before streaming does not yield a clean empty 200', async () => {
    await withProvider('initial-failure', failingProvider('401 unauthorized'), async (instance) => {
      await expect(rewrite(rewriteBody(), {}, instance)).rejects.toThrow('401 unauthorized')
    })
  })

  test('a stream that ends without any text is not reported as success', async () => {
    await withProvider('empty-stream', emptyProvider(), async (instance) => {
      await expect(rewrite(rewriteBody(), {}, instance)).rejects.toThrow('no text')
    })
  })

  test('clips oversized scalar fields but keeps selection text whole', async () => {
    const longInstruction = `${'i'.repeat(2500)}INST-END`
    const longSelection = `${'s'.repeat(3000)}SELECTION-END`
    const res = await rewrite(
      rewriteBody({
        instruction: longInstruction,
        selection: {
          text: longSelection,
          blockType: `${'y'.repeat(400)}TYPE-END`,
          prefix: `${'b'.repeat(800)}PREFIX-END`,
          suffix: `${'a'.repeat(800)}SUFFIX-END`,
        },
        context: {
          episodeTitle: `${'t'.repeat(400)}TITLE-END`,
          sceneHeading: `${'h'.repeat(400)}HEADING-END`,
          prevBlocks: [`${'p'.repeat(3000)}PREV-END`],
          nextBlocks: [],
          characters: [{ name: '林晚', description: `${'d'.repeat(900)}CHAR-END` }],
        },
      }),
    )
    expect(res.statusCode).toBe(200)
    for (const marker of [
      'INST-END',
      'TITLE-END',
      'HEADING-END',
      'TYPE-END',
      'PREV-END',
      'CHAR-END',
      'PREFIX-END',
      'SUFFIX-END',
    ]) {
      expect(captured.prompt).not.toContain(marker)
    }
    // selection.text 是载荷本身,不截断。
    expect(captured.prompt).toContain(longSelection)
  })

  test('body locale wins, otherwise Accept-Language decides', async () => {
    await rewrite(rewriteBody({ locale: 'en' }))
    expect(captured.system).toContain('You rewrite screenplay fragments')

    await rewrite(rewriteBody({ locale: undefined }), { 'accept-language': 'ru-RU,ru;q=0.9' })
    expect(captured.system).toContain('Вы переписываете фрагменты сценария')

    await rewrite(rewriteBody({ locale: 'klingon' }), { 'accept-language': 'ja-JP' })
    expect(captured.system).toContain('脚本の断片を書き換える')
  })

  test('an unknown action falls back to the custom instruction', async () => {
    await rewrite(rewriteBody({ action: 'sharpen' }))
    expect(captured.prompt).toContain(actionInstruction('zh-CN', 'custom'))
  })

  test('rejects a request without selection text', async () => {
    for (const body of [
      {},
      rewriteBody({ selection: undefined }),
      rewriteBody({ selection: { blockType: 'dialogue' } }),
      rewriteBody({ selection: { text: '   ', blockType: 'dialogue' } }),
    ]) {
      const res = await rewrite(body)
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe('INVALID_BODY')
      expect(res.json().error.message).toContain('selection.text')
    }
  })

  test('rejects a request without instruction', async () => {
    for (const body of [rewriteBody({ instruction: undefined }), rewriteBody({ instruction: '  ' })]) {
      const res = await rewrite(body)
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe('INVALID_BODY')
      expect(res.json().error.message).toContain('instruction')
    }
  })

  test('reports PROVIDER_NOT_CONFIGURED when the registry is empty', async () => {
    const res = await rewrite(rewriteBody(), {}, unconfigured)
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('PROVIDER_NOT_CONFIGURED')
  })

  test('an unregistered drama is rejected by the tenancy hook', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/dramas/nope/script/rewrite',
      payload: rewriteBody(),
    })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('DRAMA_NOT_FOUND')
  })
})
