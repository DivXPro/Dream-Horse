// Task 7: agent tool descriptions and error templates ship in both locales.
// zh-CN strings migrate verbatim from the pre-migration codebase; en strings
// are fresh LLM-facing text. The en sweep asserts zero Chinese characters in
// every tool description (and its JSON-schema parameter descriptions).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { asSchema, tool } from 'ai'
import { z } from 'zod'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { buildAgentTools } from '../src/agent/tools/registry.js'
import type { AgentToolContext } from '../src/agent/tools/registry.js'
import { createInjectAgentApi, errText } from '../src/agent/tools/api.js'
import { attachmentTools } from '../src/agent/tools/attachments.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

const WS = 'dreamloom'
const CHINESE = /[一-鿿]/

/**
 * Shot preset tokens the en schema text deliberately keeps in Chinese: the web
 * UI (ShotSettingsPopover.tsx) matches these exact values, so the en
 * framing/angle/movement field descriptions in script.ts quote them as the
 * accepted vocabulary. Everything else in an en tool schema must be Chinese-free.
 */
const EXEMPT_SHOT_PRESET_TOKENS = new Set([
  '远景', '全景', '中景', '近景', '特写',
  '平视', '俯拍', '仰拍',
  '固定', '推', '拉', '摇', '移', '跟', '手持',
])

/**
 * Serialize the tool's inputSchema through the same conversion the AI SDK
 * uses when sending tools to the provider, and return every Chinese run that
 * is NOT an exempt shot preset token. A tool without an inputSchema is a
 * failure (the sweep must never silently skip a schema).
 */
function chineseLeaksInSchema(name: string, t: { inputSchema?: Parameters<typeof asSchema>[0] }): string[] {
  expect(t.inputSchema, `${name} must carry an inputSchema`).toBeDefined()
  const serialized = JSON.stringify(asSchema(t.inputSchema).jsonSchema)
  const runs = serialized.match(/[一-鿿]+/g) ?? []
  return [...new Set(runs.filter((run) => !EXEMPT_SHOT_PRESET_TOKENS.has(run)))]
}

let app: FastifyInstance
let tmp: string
let zhCtx: AgentToolContext
let enCtx: AgentToolContext

function toolOptions() {
  // ai v7: ToolExecutionOptions carries a required `context` field.
  return { toolCallId: 't', messages: [], context: {} }
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'pi-tools-locale-'))
  app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(join(tmp, 'assets')) })
  await registerTestDramas(app, [WS])
  const base = {
    dramaId: WS,
    db: app.db,
    storage: app.storage,
    imageGen: { providers: new Map() },
    videoGen: { providers: new Map() },
    agentApi: createInjectAgentApi(app, WS),
  }
  zhCtx = { ...base, locale: 'zh-CN' }
  enCtx = { ...base, locale: 'en' }
})

afterAll(async () => {
  await app.close()
  rmSync(tmp, { recursive: true, force: true })
})

describe('locale=en tool surface', () => {
  test('schema sweep is not vacuous: it catches a Chinese .describe()', () => {
    const probe = tool({
      description: 'probe',
      inputSchema: z.object({ a: z.string().describe('未翻译的字段文案') }),
    })
    expect(chineseLeaksInSchema('probe', probe)).toEqual(['未翻译的字段文案'])
    // and the exempt tokens pass through unscathed
    const exempt = tool({
      description: 'exempt-probe',
      inputSchema: z.object({ a: z.string().describe('Shot size; use 近景 or 特写.') }),
    })
    expect(chineseLeaksInSchema('exempt-probe', exempt)).toEqual([])
    // the real en storyboard schema carries provider-facing describes and the
    // exempt shot preset tokens — proof the sweep reads actual schema text
    const shot = buildAgentTools(enCtx)['create_storyboard_shots']!
    const serialized = JSON.stringify(asSchema(shot.inputSchema).jsonSchema)
    expect(serialized).toContain('"description"')
    expect(serialized).toContain('近景')
    const runs = serialized.match(/[一-鿿]+/g) ?? []
    expect(runs.length).toBeGreaterThan(0)
    expect(runs.every((run) => EXEMPT_SHOT_PRESET_TOKENS.has(run))).toBe(true)
  })

  test('every tool description and provider-facing schema is free of Chinese', () => {
    const tools = buildAgentTools(enCtx)
    for (const [name, t] of Object.entries(tools)) {
      expect(t.description ?? '', `${name} description`).not.toMatch(CHINESE)
      expect(chineseLeaksInSchema(name, t), `${name} schema`).toEqual([])
    }
  })

  test('attachment tool descriptions and schemas are free of Chinese', () => {
    const tools = attachmentTools({
      service: { list: async () => [], read: async () => { throw new Error('unused') } },
      scope: { dramaId: WS, userId: 'u', sessionId: 's' },
      ocr: { engines: async () => [] },
      locale: 'en',
    } as never)
    for (const [name, t] of Object.entries(tools)) {
      expect(t.description ?? '', `${name} description`).not.toMatch(CHINESE)
      expect(chineseLeaksInSchema(name, t), `${name} schema`).toEqual([])
    }
  })

  test('entity tool descriptions are verb-first and carry business keywords', () => {
    const tools = buildAgentTools(enCtx)
    expect(tools['list_characters']?.description).toMatch(/^List/)
    expect(tools['list_characters']?.description).toContain('characters')
    expect(tools['upsert_character']?.description).toMatch(/^Create or update/)
    expect(tools['read_script']?.description).toMatch(/^Read/)
    expect(tools['read_script']?.description).toContain('script')
  })

  test('errText renders English for en locale', () => {
    expect(errText({ status: 400, message: 'x' }, 'en')).toBe('App API returned 400:x')
  })

  test('generation validation errors are English for en locale', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: `/api/dramas/${WS}/characters/char_locale_en`,
      payload: { id: 'char_locale_en', name: 'Locale Test', color: 'slate', createdAt: 1000 },
    })
    expect(put.statusCode).toBe(204)
    const tools = buildAgentTools(enCtx)
    const tool = tools['generate_character_image']
    const attempt = tool!.execute!(
      { characterId: 'char_locale_en', slot: 'styling', prompt: 'test' } as never,
      toolOptions(),
    )
    await expect(attempt).rejects.toThrow()
    await attempt.catch((error: unknown) => {
      expect(String((error as Error).message)).not.toMatch(CHINESE)
    })
  })
})

describe('locale=zh-CN keeps pre-migration strings', () => {
  test('zh-CN descriptions match the migrated strings verbatim', () => {
    const tools = buildAgentTools(zhCtx)
    expect(tools['list_characters']?.description).toBe('列出剧目全部角色(含关系图谱边)')
    expect(tools['read_script']?.description).toBe(
      '读取剧本文档结构:剧集、场景(标题/OMITTED 标记)、各块(动作行/台词)的文本。创作顾问与自动分镜前必调。',
    )
  })

  test('errText keeps the Chinese form by default', () => {
    expect(errText({ status: 400, message: 'x' })).toBe('应用 API 返回 400:x')
    expect(errText({ status: 400, message: 'x' }, 'zh-CN')).toBe('应用 API 返回 400:x')
  })
})
