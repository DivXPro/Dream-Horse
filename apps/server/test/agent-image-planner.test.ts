import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { MockLanguageModelV4 } from 'ai/test'
import { closeDb, createDb } from '../src/db/index.js'
import {
  characterLookAssets,
  characterLooks,
  characters,
  imageGenJobs,
  sets,
  props,
} from '../src/db/schema.js'
import { storeAsset } from '../src/storage/assets.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { AgentImagePlanner } from '../src/imagegen/agent-planner.js'
import { ImageGenService } from '../src/imagegen/service.js'
import { defaultLookId, defaultReferenceAssetRowId } from '../src/entities/looks.js'
import type { AgentLlmProvider } from '@dreamloom/agent-runtime'
import type { ImageGenProvider } from '../src/imagegen/types.js'

const WS = 'drama_agent_img'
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

function fakeImageGenWithoutReferences() {
  const config = fakeImageGen(0)
  const provider = config.providers.get('fake')!
  provider.capabilities = { ...provider.capabilities, modes: ['text_to_image'], maxReferences: 0 }
  return config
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
const originalCreateJob = ImageGenService.prototype.createJob

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'pi-agent-img-'))
  db = createDb(join(tmp, 'app.db'), migrationsFolder)
  ImageGenService.prototype.createJob = async function (dramaId, body) {
    const created = await originalCreateJob.call(this, dramaId, body)
    await this.advanceRunningJobs()
    return (await this.getJob(dramaId, created.id))!
  }
})

afterAll(() => {
  ImageGenService.prototype.createJob = originalCreateJob
  closeDb(db)
  rmSync(tmp, { recursive: true, force: true })
})

/** 造一个实体并把一张资产绑到它的图片字段。 */
async function seedEntityImage(
  kind: 'character' | 'set' | 'prop',
  id: string,
  name: string,
  field: 'avatarAssetId' | 'lookAsset' | 'imageAssetId' | 'topViewAssetId',
) {
  const base = { id, dramaId: WS, name, createdAt: 1, updatedAt: 1 }
  if (kind === 'character') {
    await db.insert(characters).values({ ...base, color: 'slate' }).onConflictDoNothing()
  } else if (kind === 'set') {
    const existing = field === 'topViewAssetId'
      ? (await db.select().from(sets).where(eq(sets.id, id)))[0]
      : undefined
    if (!existing) await db.insert(sets).values(base)
  } else {
    await db.insert(props).values(base)
  }
  const { assetId } = await storeAsset(
    { db, storage: createLocalObjectStorage(join(tmp, 'assets')) },
    {
      dramaId: WS,
      type:
        kind === 'character'
          ? field === 'lookAsset'
            ? 'character_styling'
            : 'character_avatar'
          : kind === 'set'
            ? 'set_image'
            : 'prop_image',
      buffer: TINY_PNG,
      mimeType: 'image/png',
    },
  )
  if (kind === 'character' && field === 'lookAsset') {
    const lookId = defaultLookId(id)
    await db
      .insert(characterLooks)
      .values({
        id: lookId,
        dramaId: WS,
        characterId: id,
        name: '默认造型',
        isDefault: true,
        createdAt: 1,
        updatedAt: 1,
      })
      .onConflictDoNothing()
    await db
      .insert(characterLookAssets)
      .values({
        id: defaultReferenceAssetRowId(id),
        dramaId: WS,
        lookId,
        assetId,
        role: 'reference',
        sortOrder: 0,
        createdAt: 1,
      })
      .onConflictDoUpdate({
        target: characterLookAssets.id,
        set: { lookId, assetId },
      })
  } else if (kind === 'character') {
    await db.update(characters).set({ avatarAssetId: assetId }).where(eq(characters.id, id))
  }
  else if (kind === 'set') await db.update(sets).set({ [field]: assetId }).where(eq(sets.id, id))
  else await db.update(props).set({ [field]: assetId }).where(eq(props.id, id))
  return assetId
}

const storage = () => createLocalObjectStorage(join(tmp, 'assets'))

test('Agent 选中实体:参考图含角色/布景/道具绑定图,mode=image_to_image,brief 标签同序', async () => {
  const charAsset = await seedEntityImage('character', 'character_p1', '阿黎', 'avatarAssetId')
  const charStylingAsset = await seedEntityImage('character', 'character_p1', '阿黎', 'lookAsset')
  const locAsset = await seedEntityImage('set', 'set_p1', '旧货码头', 'imageAssetId')
  const locTopAsset = await seedEntityImage('set', 'set_p1', '旧货码头', 'topViewAssetId')
  const propAsset = await seedEntityImage('prop', 'prop_p1', '青铜罗经', 'imageAssetId')
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(5),
    llm: {
      providers: new Map([
        [
          'mock',
          fakeLlm([
            toolCallStep({ characterIds: ['character_p1'], setIds: ['set_p1'], propIds: ['prop_p1'], note: '提示词提到了三者' }),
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
  expect(req.referenceAssetIds).toEqual([
    charAsset,
    charStylingAsset,
    locAsset,
    locTopAsset,
    propAsset,
  ])
  expect(req.brief?.references).toEqual([
    '角色「阿黎」形象图',
    '角色「阿黎」定妆照',
    '布景「旧货码头」堪景图',
    '布景「旧货码头」俯视布局图',
    '道具「青铜罗经」设定图',
  ])
  expect(req.brief?.note).toBe('提示词提到了三者')
})

test('单人定妆重抽不再把旧定妆照追加为参考图', async () => {
  const avatarAsset = await seedEntityImage('character', 'character_restyle', '酒馆老板', 'avatarAssetId')
  await seedEntityImage('character', 'character_restyle', '酒馆老板', 'lookAsset')
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([
        ['mock', fakeLlm([toolCallStep({ characterIds: ['character_restyle'] }), textStep('已提交')])],
      ]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, {
    prompt: '酒馆老板单人定妆照，去掉怀表链',
    targetAssetType: 'character_styling',
    mode: 'image_to_image',
    referenceAssetIds: [avatarAsset],
    brief: { references: ['角色「酒馆老板」形象图'] },
    binding: {
      entity: 'character',
      entityId: 'character_restyle',
      field: 'lookAsset',
      lookAssetRole: 'reference',
    },
  })
  const request = job.request as { referenceAssetIds: string[]; brief?: { references?: string[] } }
  expect(request.referenceAssetIds).toEqual([avatarAsset])
  expect(request.brief?.references).toEqual(['角色「酒馆老板」形象图'])
})

test('形象图重抽回到纯文生图，不带旧形象图和旧定妆照', async () => {
  await seedEntityImage('character', 'character_avatar_restyle', '酒馆老板', 'avatarAssetId')
  await seedEntityImage('character', 'character_avatar_restyle', '酒馆老板', 'lookAsset')
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([
        ['mock', fakeLlm([toolCallStep({ characterIds: ['character_avatar_restyle'] }), textStep('已提交')])],
      ]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, {
    prompt: '酒馆老板新的形象照',
    targetAssetType: 'character_avatar',
    binding: { entity: 'character', entityId: 'character_avatar_restyle', field: 'avatarAssetId' },
  })
  const request = job.request as { mode: string; referenceAssetIds: string[] }
  expect(request.mode).toBe('text_to_image')
  expect(request.referenceAssetIds).toEqual([])
})

test('三视图重抽仍保留当前定妆照作为参考图', async () => {
  await seedEntityImage('character', 'character_three_view', '酒馆老板', 'avatarAssetId')
  const stylingAsset = await seedEntityImage('character', 'character_three_view', '酒馆老板', 'lookAsset')
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([
        ['mock', fakeLlm([toolCallStep({ characterIds: ['character_three_view'] }), textStep('已提交')])],
      ]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, {
    prompt: '酒馆老板三视图定妆照',
    targetAssetType: 'character_styling',
    mode: 'image_to_image',
    referenceAssetIds: [stylingAsset],
    brief: { references: ['角色「酒馆老板」定妆照'] },
    binding: {
      entity: 'character',
      entityId: 'character_three_view',
      field: 'lookAsset',
      lookAssetRole: 'three_view',
    },
  })
  const request = job.request as { referenceAssetIds: string[] }
  expect(request.referenceAssetIds[0]).toBe(stylingAsset)
})

test('布景主图重抽不带旧主图和旧俯视图，俯视图重抽仍以主图为锚点', async () => {
  const mainAsset = await seedEntityImage('set', 'set_restyle', '酒馆', 'imageAssetId')
  const topAsset = await seedEntityImage('set', 'set_restyle', '酒馆', 'topViewAssetId')
  const options = [toolCallStep({ setIds: ['set_restyle'] }), textStep('已提交')] as const
  const makePlan = () =>
    new AgentImagePlanner({
      db,
      storage: storage(),
      imageGen: fakeImageGen(),
      llm: {
        providers: new Map([['mock', fakeLlm([...options])]]),
        defaultProvider: 'mock',
      },
      planTimeoutMs: 2000,
    })

  const mainJob = await makePlan().createAgentJob(WS, {
    prompt: '酒馆主图，去掉吧台左侧酒桶',
    targetAssetType: 'set_image',
    binding: { entity: 'set', entityId: 'set_restyle', field: 'imageAssetId' },
  })
  const mainRequest = mainJob.request as { mode: string; referenceAssetIds: string[] }
  expect(mainRequest.mode).toBe('text_to_image')
  expect(mainRequest.referenceAssetIds).toEqual([])

  const topJob = await makePlan().createAgentJob(WS, {
    prompt: '酒馆俯视布局图',
    targetAssetType: 'set_image',
    mode: 'image_to_image',
    referenceAssetIds: [mainAsset],
    binding: { entity: 'set', entityId: 'set_restyle', field: 'topViewAssetId' },
  })
  const topRequest = topJob.request as { referenceAssetIds: string[] }
  expect(topRequest.referenceAssetIds).toEqual([mainAsset])
  expect(topAsset).not.toEqual(mainAsset)
})

test('道具图重抽不再把旧道具图追加为参考图', async () => {
  await seedEntityImage('prop', 'prop_restyle', '黄铜开塞钻', 'imageAssetId')
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([
        ['mock', fakeLlm([toolCallStep({ propIds: ['prop_restyle'] }), textStep('已提交')])],
      ]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, {
    prompt: '黄铜开塞钻设定图，去掉木柄',
    targetAssetType: 'prop_image',
    binding: { entity: 'prop', entityId: 'prop_restyle', field: 'imageAssetId' },
  })
  const request = job.request as { mode: string; referenceAssetIds: string[] }
  expect(request.mode).toBe('text_to_image')
  expect(request.referenceAssetIds).toEqual([])
})

test('Agent 旧 locationIds 入参仍按布景处理', async () => {
  const setAsset = await seedEntityImage('set', 'set_legacy_ids', '旧码头', 'imageAssetId')
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(2),
    llm: {
      providers: new Map([['mock', fakeLlm([
        toolCallStep({ locationIds: ['set_legacy_ids'] }),
        textStep('已提交'),
      ])]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })

  const job = await plan.createAgentJob(WS, {
    prompt: '旧码头的无人空镜',
    targetAssetType: 'set_image',
    size: { width: 1920, height: 1080 },
  })
  const request = job.request as { referenceAssetIds: string[]; brief?: { references?: string[] } }
  expect(request.referenceAssetIds).toEqual([setAsset])
  expect(request.brief?.references).toEqual(['布景「旧码头」堪景图'])
})

test('规划说明追加到多视角参考提示之后而不是覆盖', async () => {
  const anchor = await seedEntityImage('set', 'set_multiview_note', '码头', 'imageAssetId')
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([['mock', fakeLlm([toolCallStep({ note: '保留布景锚点' }), textStep('ok')])]]),
      defaultProvider: 'mock',
    },
  })
  const job = await plan.createAgentJob(WS, {
    prompt: '码头全景',
    targetAssetType: 'production_shot',
    referenceAssetIds: [anchor],
    brief: { references: ['布景多视角'], note: '多视角参考仅用于空间关系，不要生成拼贴图' },
  })
  const note = (job.request as { brief?: { note?: string } }).brief?.note
  expect(note).toContain('多视角参考仅用于空间关系，不要生成拼贴图')
  expect(note).toContain('保留布景锚点')
})

test('布景多视角入口未提供锚定标签时仍能创建任务', async () => {
  const anchor = await seedEntityImage('set', 'set_multiview_unlabeled', '码头', 'imageAssetId')
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([['mock', fakeLlm([toolCallStep({}), textStep('ok')])]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, {
    prompt: '码头三视图',
    mode: 'image_to_image',
    targetAssetType: 'set_image',
    refId: 'set_multiview_unlabeled',
    referenceAssetIds: [anchor],
    binding: { entity: 'set', entityId: 'set_multiview_unlabeled', field: 'multiViewAssetId' },
    size: { width: 1024, height: 1024 },
  })
  expect(job.status).toBe('succeeded')
  const request = job.request as {
    referenceAssetIds: string[]
    brief?: { references?: string[] }
  }
  expect(request.referenceAssetIds).toEqual([anchor])
  expect(request.brief?.references).toEqual(['锚定参考图'])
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
  const job = await plan.createAgentJob(WS, { prompt: '任意画面', targetAssetType: 'set_image' })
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
  const job = await plan.createAgentJob(WS, { prompt: '任意画面', targetAssetType: 'set_image' })
  expect(job.status).toBe('succeeded')
})

test('生图工具创建成功后后续规划报错,不重复降级创建任务', async () => {
  let llmCalls = 0
  const failingAfterSubmit = new MockLanguageModelV4({
    doGenerate: async () => {
      llmCalls += 1
      if (llmCalls === 1) return toolCallStep({ note: '首次提交成功' })
      throw new Error('工具后规划失败')
    },
  })
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => failingAfterSubmit }]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const before = await db.select().from(imageGenJobs).where(eq(imageGenJobs.dramaId, WS))
  const job = await plan.createAgentJob(WS, { prompt: '成功后模型报错仍只创建一次', targetAssetType: 'set_image' })
  const after = await db.select().from(imageGenJobs).where(eq(imageGenJobs.dramaId, WS))

  expect(after).toHaveLength(before.length + 1)
  expect((job.request as { brief?: { note?: string } }).brief?.note).toBe('首次提交成功')
})

test('生图提交进行中发生规划超时,等待原提交且不重复创建任务', async () => {
  const imageGen = fakeImageGen()
  const provider = imageGen.providers.get('fake')!
  let generateCalls = 0
  provider.generate = async () => {
    generateCalls += 1
    if (generateCalls === 1) await new Promise((resolve) => setTimeout(resolve, 80))
    return { kind: 'completed', images: [{ data: TINY_PNG, mimeType: 'image/png' as const }] }
  }
  const submitting = new MockLanguageModelV4({ doGenerate: async () => toolCallStep({ note: '提交中' }) })
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen,
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => submitting }]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 20,
  })
  const before = await db.select().from(imageGenJobs).where(eq(imageGenJobs.dramaId, WS))
  const job = await plan.createAgentJob(WS, { prompt: '提交中超时仍只创建一次', targetAssetType: 'set_image' })
  await new Promise((resolve) => setTimeout(resolve, 100))
  const after = await db.select().from(imageGenJobs).where(eq(imageGenJobs.dramaId, WS))

  expect(generateCalls).toBe(1)
  expect(after).toHaveLength(before.length + 1)
  expect((job.request as { brief?: { note?: string } }).brief?.note).toBe('提交中')
})

test('Agent 未调用 submit_image_job:降级并记录 note', async () => {
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: { providers: new Map([['mock', fakeLlm([textStep('我不知道该怎么办')])]]), defaultProvider: 'mock' },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, { prompt: '任意画面', targetAssetType: 'set_image' })
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  expect((row!.requestJson as { brief?: { note?: string } }).brief?.note).toContain('未提交生图请求')
})

test('provider 不支持参考图:跳过 LLM 直接提交,并丢弃 provider 不接受的参考参数', async () => {
  const noRefImageGen = fakeImageGenWithoutReferences()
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
  const job = await plan.createAgentJob(WS, {
    prompt: '任意画面',
    targetAssetType: 'set_image',
    referenceAssetIds: ['asset_anchor'],
    brief: { references: ['不应保留的参考标签'] },
  })
  expect(job.status).toBe('succeeded')
  expect(generateCalls).toBe(0)
  const req = job.request as { referenceAssetIds: string[]; mode: string; brief?: { note?: string; references?: string[] } }
  expect(req.referenceAssetIds).toEqual([])
  expect(req.brief?.references).toEqual([])
  expect(req.mode).toBe('text_to_image')
  expect(req.brief?.note).toContain('不支持参考图')
})

test('adaptive + 无参考 provider + 未配置 LLM 仍去参考生成并同步清空标签', async () => {
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGenWithoutReferences(),
    llm: { providers: new Map() },
  })
  const job = await plan.createAgentJob(WS, {
    prompt: '竖向灯塔',
    targetAssetType: 'production_shot',
    aspectRatio: 'adaptive',
    mode: 'image_to_image',
    referenceAssetIds: ['asset_anchor'],
    brief: { references: ['布景锚点'], note: '多视角参考仅用于空间关系，不要拼贴' },
  })
  expect(job.status).toBe('succeeded')
  const request = job.request as {
    mode: string
    referenceAssetIds?: string[]
    brief?: { references?: string[]; note?: string }
  }
  expect(request.mode).toBe('text_to_image')
  expect(request.referenceAssetIds ?? []).toEqual([])
  expect(request.brief?.references).toEqual([])
  expect(request.brief?.note).toContain('不支持参考图')
  expect(request.brief?.note).toContain('未配置 Agent LLM')
  expect(request.brief?.note).toContain('多视角参考仅用于空间关系')
})

test('未配置 LLM:降级并记录 note', async () => {
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: { providers: new Map() },
  })
  const job = await plan.createAgentJob(WS, { prompt: '任意画面', targetAssetType: 'set_image' })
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

test('adaptive Agent 按提示词选择画幅并映射实际尺寸', async () => {
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([['mock', fakeLlm([toolCallStep({ aspectRatio: '9:16' }), textStep('竖构图')])]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, {
    prompt: '高耸衣柜的竖向特写',
    targetAssetType: 'production_shot',
    aspectRatio: 'adaptive',
    size: { width: 1920, height: 1080 },
  })
  expect((job.request as { size: { width: number; height: number } }).size).toEqual({ width: 1080, height: 1920 })
})

test('adaptive 显性模式只规划画幅,参考集合锁定为入口手动卡片', async () => {
  const anchor = await seedEntityImage('character', 'character_manual_anchor', '锚点', 'avatarAssetId')
  await seedEntityImage('character', 'character_manual_extra', '不应加入', 'avatarAssetId')
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([
        ['mock', fakeLlm([toolCallStep({ aspectRatio: '1:1', characterIds: ['character_manual_extra'] }), textStep('ok')])],
      ]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, {
    prompt: '角色特写',
    targetAssetType: 'production_shot',
    referenceMode: 'manual',
    aspectRatio: 'adaptive',
    referenceAssetIds: [anchor],
    brief: { references: ['手动角色'] },
  })
  const request = job.request as { size: unknown; referenceAssetIds: string[]; brief?: { references?: string[] } }
  expect(request.size).toEqual({ width: 1024, height: 1024 })
  expect(request.referenceAssetIds).toEqual([anchor])
  expect(request.brief?.references).toEqual(['手动角色'])
})

test('Agent 选中的实体缺少图片时仍生成并记录缺少参考图', async () => {
  await db.insert(characters).values({
    id: 'character_without_image',
    dramaId: WS,
    name: '无图角色',
    color: 'slate',
    createdAt: 1,
    updatedAt: 1,
  })
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([['mock', fakeLlm([toolCallStep({ characterIds: ['character_without_image'] }), textStep('ok')])]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, { prompt: '无图角色走过', targetAssetType: 'production_shot' })
  expect(job.status).toBe('succeeded')
  expect((job.request as { brief?: { note?: string } }).brief?.note).toContain('缺少参考图')
})

test('固定画幅不接受 Agent 工具覆盖尺寸', async () => {
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([['mock', fakeLlm([toolCallStep({ aspectRatio: '9:16' }), textStep('ok')])]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, {
    prompt: '横幅画面',
    targetAssetType: 'production_shot',
    aspectRatio: '16:9',
    size: { width: 1920, height: 1080 },
  })
  expect((job.request as { size: unknown }).size).toEqual({ width: 1920, height: 1080 })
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
    binding: { entity: 'character', entityId: 'character_p3', field: 'lookAsset', lookAssetRole: 'reference' },
  })
  const row = (await db.select().from(imageGenJobs).where(eq(imageGenJobs.id, job.id)))[0]
  const req = row!.requestJson as { referenceAssetIds: string[]; brief?: { references?: string[] } }
  expect(req.referenceAssetIds).toEqual([charA])
  expect(req.brief?.references).toEqual(['角色「老周」形象图'])
})

test('智能补全:显性锚点标签注入规划提示,要求 Agent 只补充未覆盖实体', async () => {
  const anchor = await seedEntityImage('character', 'character_anchor_prompt', '林萧', 'avatarAssetId')
  let capturedPrompt = ''
  const steps = [toolCallStep({}), textStep('ok')]
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      capturedPrompt = JSON.stringify(options.prompt)
      const step = steps.shift()
      if (!step) throw new Error('no more steps')
      return step
    },
  })
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([
        ['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model }],
      ]),
      defaultProvider: 'mock',
    },
  })
  await plan.createAgentJob(WS, {
    prompt: '林萧在码头',
    targetAssetType: 'production_shot',
    referenceAssetIds: [anchor],
    brief: { references: ['角色「林萧」形象图'] },
  })
  expect(capturedPrompt).toContain('角色「林萧」形象图')
  expect(capturedPrompt).toContain('补充')
})

const CJK = /[一-鿿]/

type CapturedCall = {
  prompt: unknown
  tools: { name: string; description?: string }[] | undefined
}

function captureModel(steps: GenerateResult[]) {
  const calls: CapturedCall[] = []
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      calls.push({ prompt: options.prompt, tools: options.tools as CapturedCall['tools'] })
      const step = steps.shift()
      if (!step) throw new Error('no more steps')
      return step
    },
  })
  return { model, calls }
}

function messageTexts(prompt: unknown, role: string): string {
  return (prompt as { role?: string; content?: unknown }[])
    .filter((m) => m.role === role)
    .flatMap((m) => contentTexts(m.content))
    .join('\n')
}

function contentTexts(content: unknown): string[] {
  if (typeof content === 'string') return [content]
  if (!Array.isArray(content)) return []
  return content.map((c) => (typeof c === 'string' ? c : ((c as { text?: string }).text ?? '')))
}

function capturedModelText(call: CapturedCall): string {
  const body = (call.prompt as { content?: unknown }[]).flatMap((m) => contentTexts(m.content)).join('\n')
  const toolText = (call.tools ?? []).map((t) => `${t.name}: ${t.description ?? ''}`).join('\n')
  return `${body}\n${toolText}`
}

const IMAGE_PLANNER_SYSTEM_ZH = [
  '你是生图参考图规划器。用户要生成一张图,提示词由用户给定,你的唯一任务是判断提示词中提到了哪些已登记的角色、布景、道具,然后调用 submit_image_job 提交生图。',
  '规则:',
  '- 先调用 list_characters / list_sets / list_props 查看已登记的实体(可只查你判断相关的类别)。',
  '- 只选提示词中明确出现、或指代能唯一对应的实体;没有把握就不选,宁缺毋滥。',
  '- 提示词提到的实体不存在时,不要编造,直接不选。',
  '- 不要改写用户提示词,不要调用 submit_image_job 之外的任何写操作;一次任务只调用一次 submit_image_job。',
  '- submit 后用一句话说明选了哪些实体、为什么。',
].join('\n')

test('locale=zh-CN 时系统提示、用户提示与提交工具描述保持迁移前原文', async () => {
  const { model, calls } = captureModel([toolCallStep({}), textStep('ok')])
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model }]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  await plan.createAgentJob(WS, { prompt: '黄昏,空镜', targetAssetType: 'production_shot' }, 'zh-CN')
  expect(calls.length).toBeGreaterThan(0)
  const call = calls[0]!
  expect(messageTexts(call.prompt, 'system')).toBe(IMAGE_PLANNER_SYSTEM_ZH)
  expect(messageTexts(call.prompt, 'user')).toBe('要生成的画面提示词:\n黄昏,空镜')
  const submit = (call.tools ?? []).find((t) => t.name === 'submit_image_job')
  expect(submit?.description).toBe(
    '提交生图任务。入参是提示词中相关实体的 id;prompt/尺寸/回填绑定等由系统按原请求注入,不要关心。未登记的实体不要编造。一次任务只能调用一次本工具。',
  )
})

test('locale=en 时规划器面向模型的输出(系统提示/用户提示/工具描述)无中文', async () => {
  const anchor = await seedEntityImage('character', 'character_anchor_en', 'Lin Xiao', 'avatarAssetId')
  const { model, calls } = captureModel([toolCallStep({ aspectRatio: '9:16' }), textStep('ok')])
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model }]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  await plan.createAgentJob(WS, {
    prompt: 'Lin Xiao stands at the old dock at dusk',
    targetAssetType: 'production_shot',
    aspectRatio: 'adaptive',
    referenceAssetIds: [anchor],
    brief: { references: ['Character "Lin Xiao" portrait'] },
  }, 'en')
  expect(calls.length).toBeGreaterThan(0)
  for (const call of calls) expect(capturedModelText(call)).not.toMatch(CJK)
})

test('locale=en localizes missing-reference entity labels in the user-visible note', async () => {
  await db.insert(characters).values({
    id: 'character_en_missing_note', dramaId: WS, name: 'Lin Xiao', color: 'slate', createdAt: 1, updatedAt: 1,
  })
  await db.insert(sets).values({
    id: 'set_en_missing_note', dramaId: WS, name: 'Old Dock', createdAt: 1, updatedAt: 1,
  })
  await db.insert(props).values({
    id: 'prop_en_missing_note', dramaId: WS, name: 'Brass Compass', createdAt: 1, updatedAt: 1,
  })
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([['mock', fakeLlm([
        toolCallStep({
          characterIds: ['character_en_missing_note'],
          setIds: ['set_en_missing_note'],
          propIds: ['prop_en_missing_note'],
        }),
        textStep('ok'),
      ])]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  const job = await plan.createAgentJob(WS, {
    prompt: 'Lin Xiao holds the Brass Compass at Old Dock',
    targetAssetType: 'production_shot',
  }, 'en')
  expect((job.request as { brief?: { note?: string } }).brief?.note).toBe(
    'missing reference images: Character "Lin Xiao", Set "Old Dock", Prop "Brass Compass"',
  )
})

test('locale=en joins two planner anchor labels with English punctuation', async () => {
  const character = await seedEntityImage('character', 'character_en_two_anchors', 'Lin Xiao', 'avatarAssetId')
  const set = await seedEntityImage('set', 'set_en_two_anchors', 'Old Dock', 'imageAssetId')
  const { model, calls } = captureModel([toolCallStep({}), textStep('ok')])
  const plan = new AgentImagePlanner({
    db,
    storage: storage(),
    imageGen: fakeImageGen(),
    llm: {
      providers: new Map([['mock', { id: 'mock', capabilities: { models: ['mock'], toolCalling: true }, model: () => model }]]),
      defaultProvider: 'mock',
    },
    planTimeoutMs: 2000,
  })
  await plan.createAgentJob(WS, {
    prompt: 'Lin Xiao at Old Dock',
    targetAssetType: 'production_shot',
    referenceAssetIds: [character, set],
    brief: { references: ['Character "Lin Xiao" portrait', 'Set "Old Dock" scouting image'] },
  }, 'en')
  const system = messageTexts(calls[0]!.prompt, 'system')
  expect(system).toContain(
    'The user has explicitly added these reference assets: Character "Lin Xiao" portrait, Set "Old Dock" scouting image.',
  )
  expect(system).not.toContain('、')
})
