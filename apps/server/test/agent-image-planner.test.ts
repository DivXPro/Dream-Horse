import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { createDb } from '../src/db/index.js'
import { characters, imageGenJobs, locations, props } from '../src/db/schema.js'
import { storeAsset } from '../src/storage/assets.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { AgentImagePlanner } from '../src/imagegen/agent-planner.js'
import type { AgentLlmProvider } from '../src/agent/llm/types.js'
import type { ImageGenProvider } from '../src/imagegen/types.js'

const WS = 'workspace_agent_img'
const migrationsFolder = new URL('../drizzle', import.meta.url).pathname
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

/** 从 ai/test 的 mock 推断结果类型,避免直接依赖(未声明的)@ai-sdk/provider 包。 */
type GenerateResult = Awaited<ReturnType<MockLanguageModelV4['doGenerate']>>

const USAGE: GenerateResult['usage'] = {
  inputTokens: { total: 0, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 0, text: undefined, reasoning: undefined },
}

function toolCallStep(input: Record<string, unknown>): GenerateResult {
  return {
    content: [{ type: 'tool-call', toolCallId: 'c1', toolName: 'submit_image_job', input: JSON.stringify(input) }],
    finishReason: { unified: 'tool-calls', raw: undefined },
    usage: USAGE,
    warnings: [],
  }
}
const textStep = (text: string): GenerateResult => ({
  content: [{ type: 'text', text }],
  finishReason: { unified: 'stop', raw: undefined },
  usage: USAGE,
  warnings: [],
})

function fakeImageGen(maxReferences = 4): {
  providers: Map<string, ImageGenProvider>
  defaultProvider: string
} {
  return {
    providers: new Map([
      [
        'fake',
        {
          id: 'fake',
          capabilities: {
            modes: ['text_to_image', 'image_to_image'],
            sizeHandling: 'arbitrary',
            maxReferences,
            supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
            execution: 'sync',
          },
          async generate() {
            return { kind: 'completed', images: [{ data: TINY_PNG, mimeType: 'image/png' }] }
          },
        } satisfies ImageGenProvider,
      ],
    ]),
    defaultProvider: 'fake',
  }
}

function fakeLlm(steps: GenerateResult[]): AgentLlmProvider {
  const model = new MockLanguageModelV4({ doGenerate: steps })
  return {
    id: 'mock',
    capabilities: { models: ['mock'], toolCalling: true },
    model: () => model,
  }
}

let tmp: string
let db: ReturnType<typeof createDb>

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'pi-agent-img-'))
  db = createDb(join(tmp, 'app.db'), migrationsFolder)
})

afterAll(() => rmSync(tmp, { recursive: true, force: true }))

/** 造一个实体并把一张资产绑到它的图片字段。 */
async function seedEntityImage(
  kind: 'character' | 'location' | 'prop',
  id: string,
  name: string,
  field: 'avatarAssetId' | 'stylingAssetId' | 'imageAssetId',
) {
  const base = { id, workspaceId: WS, name, createdAt: 1, updatedAt: 1 }
  if (kind === 'character') {
    await db.insert(characters).values({ ...base, color: 'slate' })
  } else if (kind === 'location') {
    await db.insert(locations).values(base)
  } else {
    await db.insert(props).values(base)
  }
  const { assetId } = await storeAsset(
    { db, storage: createLocalObjectStorage(join(tmp, 'assets')) },
    {
      workspaceId: WS,
      type: kind === 'character' ? 'character_avatar' : kind === 'location' ? 'location_image' : 'prop_image',
      buffer: TINY_PNG,
      mimeType: 'image/png',
    },
  )
  if (kind === 'character') await db.update(characters).set({ [field]: assetId }).where(eq(characters.id, id))
  else if (kind === 'location') await db.update(locations).set({ [field]: assetId }).where(eq(locations.id, id))
  else await db.update(props).set({ [field]: assetId }).where(eq(props.id, id))
  return assetId
}

const storage = () => createLocalObjectStorage(join(tmp, 'assets'))

test('Agent 选中实体:参考图含角色/场地/道具绑定图,mode=image_to_image,brief 标签同序', async () => {
  const charAsset = await seedEntityImage('character', 'character_p1', '阿黎', 'avatarAssetId')
  const locAsset = await seedEntityImage('location', 'location_p1', '旧货码头', 'imageAssetId')
  const propAsset = await seedEntityImage('prop', 'prop_p1', '青铜罗经', 'imageAssetId')
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([
        [
          'mock',
          fakeLlm([
            toolCallStep({ characterIds: ['character_p1'], locationIds: ['location_p1'], propIds: ['prop_p1'], note: '提示词提到了三者' }),
            textStep('已提交'),
          ]),
        ],
      ]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, {
    prompt: '黄昏,阿黎站在旧货码头,掏出青铜罗经',
    targetAssetType: 'storyboard_shot',
    size: { width: 1920, height: 1080 },
  })
  expect(job.status).toBe('succeeded')
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  const req = row!.requestJson as {
    mode: string
    referenceAssetIds: string[]
    brief?: { references?: string[]; note?: string }
  }
  expect(req.mode).toBe('image_to_image')
  expect(req.referenceAssetIds).toEqual([charAsset, locAsset, propAsset])
  expect(req.brief?.references).toEqual(['角色「阿黎」形象图', '场地「旧货码头」堪景图', '道具「青铜罗经」设定图'])
  expect(req.brief?.note).toBe('提示词提到了三者')
})

test('Agent 空选择:退化为 text_to_image', async () => {
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: { providers: new Map([['mock', fakeLlm([toolCallStep({}), textStep('无相关实体')])]]), defaultProvider: 'mock' },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, { prompt: '一杯咖啡的静物照', targetAssetType: 'prop_image' })
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  expect((row!.requestJson as { mode: string }).mode).toBe('text_to_image')
})

test('Agent 空选择且入口自称 image_to_image:仍按 text_to_image 提交(零参考的 i2i 非法)', async () => {
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: { providers: new Map([['mock', fakeLlm([toolCallStep({}), textStep('无相关实体')])]]), defaultProvider: 'mock' },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, {
    prompt: '定妆照补充',
    targetAssetType: 'character_styling',
    mode: 'image_to_image',
  })
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  expect((row!.requestJson as { mode: string }).mode).toBe('text_to_image')
})

test('LLM 抛错:降级机械模式并写入 note', async () => {
  const failing = new MockLanguageModelV4({
    doGenerate: async () => {
      throw new Error('provider exploded')
    },
  })
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => failing }]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, { prompt: '任意画面', targetAssetType: 'location_image' })
  expect(job.status).toBe('succeeded')
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  const req = row!.requestJson as { brief?: { note?: string } }
  expect(req.brief?.note).toContain('规划降级')
})

test('LLM 超时:降级机械模式', async () => {
  const hanging = new MockLanguageModelV4({
    doGenerate: () => new Promise<GenerateResult>(() => {}),
  })
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => hanging }]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 100,
  })
  const job = await plan.createAgentJob(WS, { prompt: '任意画面', targetAssetType: 'location_image' })
  expect(job.status).toBe('succeeded')
})

test('Agent 未调用 submit_image_job:降级并记录 note', async () => {
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: { providers: new Map([['mock', fakeLlm([textStep('我不知道该怎么办')])]]), defaultProvider: 'mock' },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, { prompt: '任意画面', targetAssetType: 'location_image' })
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  expect((row!.requestJson as { brief?: { note?: string } }).brief?.note).toContain('未提交生图请求')
})

test('provider 不支持参考图:跳过 LLM 直接提交,并丢弃 provider 不接受的参考参数', async () => {
  const noRefImageGen = {
    providers: new Map<string, ImageGenProvider>([
      [
        'fake',
        {
          id: 'fake',
          capabilities: {
            modes: ['text_to_image'],
            sizeHandling: 'arbitrary',
            maxReferences: 0,
            supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
            execution: 'sync',
          },
          async generate() {
            return { kind: 'completed', images: [{ data: TINY_PNG, mimeType: 'image/png' }] }
          },
        },
      ],
    ]),
    defaultProvider: 'fake',
  }
  let generateCalls = 0
  const counting = new MockLanguageModelV4({
    doGenerate: async () => {
      generateCalls += 1
      return textStep('不该被调用')
    },
  })
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: noRefImageGen,
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => counting }]]),
      defaultProvider: 'mock',
    },
  })
  const job = await plan.createAgentJob(WS, { prompt: '任意画面', targetAssetType: 'location_image', referenceAssetIds: ['asset_anchor'] })
  expect(job.status).toBe('succeeded')
  expect(generateCalls).toBe(0)
  const req = job.request as { referenceAssetIds: string[]; mode: string; brief?: { note?: string } }
  expect(req.referenceAssetIds).toEqual([])
  expect(req.mode).toBe('text_to_image')
  expect(req.brief?.note).toContain('不支持参考图')
})

test('未配置 LLM:降级并记录 note', async () => {
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: { providers: new Map() },
  })
  const job = await plan.createAgentJob(WS, { prompt: '任意画面', targetAssetType: 'location_image' })
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  expect((row!.requestJson as { brief?: { note?: string } }).brief?.note).toContain('未配置 Agent LLM')
})

test('无效实体 id:工具报错回喂,Agent 修正后成功', async () => {
  const propAsset = await seedEntityImage('prop', 'prop_p2', '黄铜怀表', 'imageAssetId')
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([
        [
          'mock',
          fakeLlm([
            toolCallStep({ propIds: ['prop_missing'] }),
            toolCallStep({ propIds: ['prop_p2'] }),
            textStep('已修正'),
          ]),
        ],
      ]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, { prompt: '黄铜怀表特写', targetAssetType: 'prop_image' })
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  expect((row!.requestJson as { referenceAssetIds: string[] }).referenceAssetIds).toEqual([propAsset])
})

test('入口锚定与 Agent 选择合并去重,超上限按优先级截断', async () => {
  const charA = await seedEntityImage('character', 'character_p3', '老周', 'avatarAssetId')
  await seedEntityImage('character', 'character_p4', '阿May', 'avatarAssetId')
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(1), // maxReferences=1:只留锚定
    llm: {
      providers: new Map([
        ['mock', fakeLlm([toolCallStep({ characterIds: ['character_p3', 'character_p4'] }), textStep('ok')])],
      ]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, {
    prompt: '定妆照,加入一点码头气质',
    targetAssetType: 'character_styling',
    mode: 'image_to_image',
    referenceAssetIds: [charA],
    brief: { references: ['角色「老周」形象图'] },
    binding: { entity: 'character', entityId: 'character_p3', field: 'stylingAssetId' },
  })
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  const req = row!.requestJson as { referenceAssetIds: string[]; brief?: { references?: string[] } }
  expect(req.referenceAssetIds).toEqual([charA])
  expect(req.brief?.references).toEqual(['角色「老周」形象图'])
})
