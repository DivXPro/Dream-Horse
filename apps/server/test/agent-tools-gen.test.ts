import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { closeDb, createDb } from '../src/db/index.js'
import {
  characterLookAssets,
  characterLooks,
  characters,
  imageGenJobs,
  locations,
  props,
} from '../src/db/schema.js'
import { createEventBus } from '../src/realtime/event-bus.js'
import type { EventBus } from '../src/realtime/event-bus.js'
import { storeAsset } from '../src/storage/assets.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { buildAgentTools } from '../src/agent/tools/registry.js'
import type { AgentToolContext } from '../src/agent/tools/registry.js'
import type { ImageGenProvider } from '../src/imagegen/types.js'
import { ImageGenService } from '../src/imagegen/service.js'
import type { VideoGenProvider, VideoGenRequest } from '../src/videogen/types.js'
import { unusedAgentApi } from './fixtures/unused-agent-api.js'
import {
  defaultLookId,
  defaultReferenceAssetRowId,
  readDefaultLook,
} from '../src/entities/looks.js'

const WS = 'dreamloom'
const migrationsFolder = new URL('../drizzle', import.meta.url).pathname
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

function fakeImageProvider(): ImageGenProvider {
  return {
    id: 'fake',
    capabilities: {
      modes: ['text_to_image', 'image_to_image'],
      sizeHandling: 'arbitrary',
      maxReferences: 4,
      supports: { seed: false, negativePrompt: false, watermark: false, mask: false, series: false },
      execution: 'sync',
    },
    async generate() {
      return { kind: 'completed', images: [{ data: TINY_PNG, mimeType: 'image/png' }] }
    },
  }
}

let ctx: AgentToolContext
let bus: EventBus
let publishedKinds: string[][]
let tmp: string

async function callTool(name: string, input: unknown) {
  const tools = buildAgentTools(ctx)
  const tool = tools[name]
  if (!tool?.execute) throw new Error(`tool ${name} has no execute`)
  // ai v7: ToolExecutionOptions carries a required `context` field.
  return tool.execute(input as never, { toolCallId: 't', messages: [], context: {} })
}

function imageService() {
  return new ImageGenService({
    db: ctx.db,
    storage: ctx.storage,
    config: ctx.imageGen,
    ...(ctx.events ? { events: ctx.events } : {}),
  })
}

async function advanceImages(): Promise<void> {
  await imageService().advanceRunningJobs()
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'pi-gen-'))
  bus = createEventBus()
  publishedKinds = []
  bus.subscribe(WS, (event) => publishedKinds.push(event.kinds))
  ctx = {
    dramaId: WS,
    db: createDb(join(tmp, 'app.db'), migrationsFolder),
    storage: createLocalObjectStorage(join(tmp, 'assets')),
    imageGen: { providers: new Map([['fake', fakeImageProvider()]]), defaultProvider: 'fake' },
    videoGen: { providers: new Map() },
    events: bus,
    agentApi: unusedAgentApi,
    locale: 'zh-CN',
  }
})
afterAll(() => {
  closeDb(ctx.db)
  rmSync(tmp, { recursive: true, force: true })
})

const insertCharacter = (id: string) =>
  ctx.db.insert(characters).values({ id, dramaId: WS, name: '阿黎', color: 'slate', createdAt: 1, updatedAt: 1 })
const insertLocation = (id: string) =>
  ctx.db.insert(locations).values({ id, dramaId: WS, name: '旧货码头', createdAt: 1, updatedAt: 1 })
const insertProp = (id: string) =>
  ctx.db.insert(props).values({ id, dramaId: WS, name: '青铜罗经', createdAt: 1, updatedAt: 1 })
async function insertDefaultLook(characterId: string, referenceAssetId?: string, stylingNote?: string) {
  const lookId = defaultLookId(characterId)
  await ctx.db.insert(characterLooks).values({
    id: lookId,
    dramaId: WS,
    characterId,
    name: '默认造型',
    stylingNote: stylingNote ?? null,
    isDefault: true,
    createdAt: 1,
    updatedAt: 1,
  })
  if (referenceAssetId) {
    await ctx.db.insert(characterLookAssets).values({
      id: defaultReferenceAssetRowId(characterId),
      dramaId: WS,
      lookId,
      assetId: referenceAssetId,
      role: 'reference',
      sortOrder: 0,
      createdAt: 1,
    })
  }
}

describe('generation / assets / preferences tools', () => {
  test('list_image_providers advertises capabilities', async () => {
    const out = (await callTool('list_image_providers', {})) as { providers: { id: string }[]; defaultProvider: string }
    expect(out.providers.map((p) => p.id)).toEqual(['fake'])
    expect(out.defaultProvider).toBe('fake')
  })

  test('location and storyboard image tools declare empty-scene and people policies', () => {
    const tools = buildAgentTools(ctx)
    expect(tools['generate_location_image']?.description).toContain('无角色空镜')
    expect(tools['generate_location_image']?.description).toContain('布局简洁清晰')
    expect(tools['generate_storyboard_image']?.description).toContain('背景角色')
    expect(tools['generate_storyboard_image']?.description).toContain('剧情、场地和时间')
  })

  test('raw create_image_job is no longer exposed to the agent', () => {
    const tools = buildAgentTools(ctx)
    expect(tools['create_image_job']).toBeUndefined()
  })

  test('generate_character_image(avatar) fills avatarAssetId on completion and broadcasts', async () => {
    await insertCharacter('character_gen_1')
    await insertDefaultLook('character_gen_1', undefined, '不应进入形象图的红色斗篷')
    const out = (await callTool('generate_character_image', {
      characterId: 'character_gen_1',
      slot: 'avatar',
      prompt: '码头边的少女,晨雾',
    })) as { jobId: string; status: string; applied: boolean }
    expect(out.status).toBe('queued')
    expect(out.applied).toBe(false)
    await advanceImages()

    const row = (await ctx.db.select().from(characters).where(eq(characters.id, 'character_gen_1')))[0]
    expect(row?.avatarAssetId).toMatch(/^asset_/)
    expect(publishedKinds).toContainEqual(['characters'])
    const job = (await ctx.db.select().from(imageGenJobs)).find((r) => r.id === out.jobId)
    const request = job?.requestJson as { prompt: string }
    expect(request.prompt).toBe('码头边的少女,晨雾')
  })

  test('generate_character_image(styling) uses the avatar as reference, carries appearance and styling text, and fills the default look', async () => {
    // character_gen_1 got its avatar from the previous test; 服化道生成以
    // 形象图为参考图 + 形象与服化道描述为文本参考(定妆换造型不换脸)。
    await ctx.db
      .update(characters)
      .set({ appearance: '清瘦少年,眉眼锋利,短寸黑发' })
      .where(eq(characters.id, 'character_gen_1'))
    await ctx.db
      .update(characterLooks)
      .set({ stylingNote: '窄袖劲装,皮质护腕,银灰腰封' })
      .where(eq(characterLooks.characterId, 'character_gen_1'))
    const out = (await callTool('generate_character_image', {
      characterId: 'character_gen_1',
      slot: 'styling',
      prompt: '三视图定妆照,纯色背景',
    })) as { jobId: string; status: string; applied: boolean }
    expect(out.status).toBe('queued')
    expect(out.applied).toBe(false)
    await advanceImages()
    const row = (await ctx.db.select().from(characters).where(eq(characters.id, 'character_gen_1')))[0]
    const look = await readDefaultLook(ctx.db, WS, 'character_gen_1')
    expect(look?.assets.find((asset) => asset.role === 'reference')?.assetId).toMatch(/^asset_/)

    const job = (await ctx.db.select().from(imageGenJobs)).find((r) => r.id === out.jobId)
    const request = job?.requestJson as { prompt: string; referenceAssetIds: string[] }
    expect(request.prompt).toBe(
      '形象描述:清瘦少年,眉眼锋利,短寸黑发\n服化道描述:窄袖劲装,皮质护腕,银灰腰封\n三视图定妆照,纯色背景',
    )
    expect(request.referenceAssetIds).toEqual([row?.avatarAssetId])
  })

  test('generate_character_image(styling) without an avatar is rejected', async () => {
    await insertCharacter('character_gen_2')
    await expect(
      callTool('generate_character_image', { characterId: 'character_gen_2', slot: 'styling', prompt: 'x' }),
    ).rejects.toThrow(/形象图/)
  })

  test('generate_character_image with an unknown character is rejected', async () => {
    await expect(
      callTool('generate_character_image', { characterId: 'character_nope', slot: 'avatar', prompt: 'x' }),
    ).rejects.toThrow(/not found/)
  })

  test('generate_location_image fills imageAssetId; get_job_status reads the job; list_assets sees the result', async () => {
    await insertLocation('location_gen_1')
    const out = (await callTool('generate_location_image', {
      locationId: 'location_gen_1',
      prompt: '码头夜景,雾中孤灯',
    })) as { jobId: string; status: string; applied: boolean }
    expect(out.status).toBe('queued')
    expect(out.applied).toBe(false)
    await advanceImages()

    const row = (await ctx.db.select().from(locations).where(eq(locations.id, 'location_gen_1')))[0]
    expect(row?.imageAssetId).toMatch(/^asset_/)
    expect(publishedKinds).toContainEqual(['locations'])

    const status = (await callTool('get_job_status', { kind: 'image', jobId: out.jobId })) as { status: string; assetIds: string[] | null }
    expect(status.status).toBe('succeeded')
    expect(status.assetIds?.[0]).toBe(row?.imageAssetId)
    const assets = (await callTool('list_assets', { type: 'location_image' })) as { assets: { id: string; url: string }[] }
    expect(assets.assets.map((a) => a.id)).toContain(row?.imageAssetId)
  })

  test('generate_location_image without a configured provider surfaces a tool error', async () => {
    await insertLocation('location_gen_2')
    await expect(
      callTool('generate_location_image', { locationId: 'location_gen_2', prompt: 'x', provider: 'nope' }),
    ).rejects.toThrow(/provider/i)
  })

  test('generate_prop_image fills imageAssetId and broadcasts', async () => {
    await insertProp('prop_gen_1')
    const out = (await callTool('generate_prop_image', {
      propId: 'prop_gen_1',
      prompt: '青铜罗经道具设定图,纯色背景',
    })) as { jobId: string; status: string; applied: boolean }
    expect(out.status).toBe('queued')
    expect(out.applied).toBe(false)
    await advanceImages()

    const row = (await ctx.db.select().from(props).where(eq(props.id, 'prop_gen_1')))[0]
    expect(row?.imageAssetId).toMatch(/^asset_/)
    expect(publishedKinds).toContainEqual(['props'])

    const assets = (await callTool('list_assets', { type: 'prop_image' })) as { assets: { id: string }[] }
    expect(assets.assets.map((item) => item.id)).toContain(row?.imageAssetId)
  })

  test('generate_prop_image rejects an unknown prop', async () => {
    await expect(
      callTool('generate_prop_image', { propId: 'prop_nope', prompt: 'x' }),
    ).rejects.toThrow(/not found/)
  })

  test('generate_storyboard_image resolves reference images with a legend and binds the shot', async () => {
    // 参考资产必须真实存在(createJob 校验):场地堪景图 + 角色形象/定妆。
    const storage = { db: ctx.db, storage: ctx.storage }
    const locImg = await storeAsset(storage, { dramaId: WS, type: 'location_image', buffer: TINY_PNG, mimeType: 'image/png' })
    const multiView = await storeAsset(storage, { dramaId: WS, type: 'location_image', buffer: TINY_PNG, mimeType: 'image/png' })
    const avatar = await storeAsset(storage, { dramaId: WS, type: 'character_avatar', buffer: TINY_PNG, mimeType: 'image/png' })
    const styling = await storeAsset(storage, { dramaId: WS, type: 'character_styling', buffer: TINY_PNG, mimeType: 'image/png' })
    await ctx.db.insert(locations).values({ id: 'location_sb_1', dramaId: WS, name: '旧货码头', imageAssetId: locImg.assetId, multiViewAssetId: multiView.assetId, createdAt: 1, updatedAt: 1 })
    await ctx.db.insert(characters).values({
      id: 'character_sb_1', dramaId: WS, name: '老周', color: 'sage',
      avatarAssetId: avatar.assetId, createdAt: 1, updatedAt: 1,
    })
    await insertDefaultLook('character_sb_1', styling.assetId)

    const out = (await callTool('generate_storyboard_image', {
      shotId: 'shot_sb_1',
      sceneId: 'scene_sb_1',
      prompt: '老周提灯穿过集装箱迷宫',
      characterIds: ['character_sb_1'],
      locationId: 'location_sb_1',
    })) as { jobId: string; status: string; applied: boolean }
    expect(out.status).toBe('queued')
    await advanceImages()

    const status = (await callTool('get_job_status', { kind: 'image', jobId: out.jobId })) as { status: string }
    expect(status.status).toBe('succeeded')
    const job = (await ctx.db.select().from(imageGenJobs)).find((row) => row.id === out.jobId)
    const request = job?.requestJson as {
      refId: string
      referenceAssetIds: string[]
      binding: unknown
      composedPrompt: string
    }
    // 参考图按 场地主图 → 多视角 → 形象 → 定妆 顺序提交,说明标签同序。
    expect(request.refId).toBe('shot_sb_1')
    expect(request.referenceAssetIds).toEqual([locImg.assetId, multiView.assetId, avatar.assetId, styling.assetId])
    expect(request.binding).toEqual({ entity: 'shot', entityId: 'shot_sb_1', sceneId: 'scene_sb_1' })
    expect(request.composedPrompt).toContain('参考图 1:场地「旧货码头」堪景图')
    expect(request.composedPrompt).toContain('参考图 2:场地「旧货码头」多视角图(空间结构与机位关系参考)')
    expect(request.composedPrompt).toContain('参考图 3:角色「老周」形象图')
    expect(request.composedPrompt).toContain('参考图 4:角色「老周」定妆照')
    expect(request.composedPrompt).toContain('规划说明:场地多视角图仅作空间参考；输出一个单一镜头画面，不要生成多宫格或多视角拼图。')
    // shot 在客户端 CRDT,服务端只广播 assets 事件(回填由客户端监听完成)。
    expect(publishedKinds).toContainEqual(['assets'])
  })

  test('generate_storyboard_image includes a location top view after the multi-view reference', async () => {
    const storage = { db: ctx.db, storage: ctx.storage }
    const locImg = await storeAsset(storage, { dramaId: WS, type: 'location_image', buffer: TINY_PNG, mimeType: 'image/png' })
    const multiView = await storeAsset(storage, { dramaId: WS, type: 'location_image', buffer: TINY_PNG, mimeType: 'image/png' })
    const topView = await storeAsset(storage, { dramaId: WS, type: 'location_image', buffer: TINY_PNG, mimeType: 'image/png' })
    await ctx.db.insert(locations).values({
      id: 'location_sb_top', dramaId: WS, name: '旧货码头',
      imageAssetId: locImg.assetId, multiViewAssetId: multiView.assetId, topViewAssetId: topView.assetId,
      createdAt: 1, updatedAt: 1,
    })

    const out = (await callTool('generate_storyboard_image', {
      shotId: 'shot_sb_top', sceneId: 'scene_sb_top', prompt: '码头全景',
      characterIds: [], locationId: 'location_sb_top',
    })) as { jobId: string }
    const job = (await ctx.db.select().from(imageGenJobs)).find((row) => row.id === out.jobId)
    const request = job?.requestJson as { referenceAssetIds: string[]; composedPrompt: string }
    expect(request.referenceAssetIds).toEqual([locImg.assetId, multiView.assetId, topView.assetId])
    expect(request.composedPrompt).toContain('参考图 3:场地「旧货码头」俯视布局图(平面结构与动线参考)')
  })

  test('generate_storyboard_image rejects an unknown character', async () => {
    await expect(
      callTool('generate_storyboard_image', {
        shotId: 'shot_x', sceneId: 'scene_x', prompt: 'x', characterIds: ['character_nope'],
      }),
    ).rejects.toThrow(/not found/)
  })

  test('generation tools inherit the drama content language', async () => {
    const previousLanguage = ctx.contentLanguage
    ctx.contentLanguage = 'en'
    try {
      await insertLocation('location_gen_language')
      const locationResult = (await callTool('generate_location_image', {
        locationId: 'location_gen_language',
        prompt: 'An empty harbor office',
      })) as { jobId: string }
      const locationJob = (await ctx.db.select().from(imageGenJobs)).find((row) => row.id === locationResult.jobId)
      expect((locationJob?.requestJson as { contentLanguage?: string }).contentLanguage).toBe('en')

      await insertCharacter('character_gen_language')
      await ctx.db.update(characters).set({ appearance: 'short hair' }).where(eq(characters.id, 'character_gen_language'))
      const portraitResult = (await callTool('generate_character_image', {
        characterId: 'character_gen_language', slot: 'avatar', prompt: 'A shoulders-up portrait',
      })) as { jobId: string }
      await advanceImages()
      const portraitJob = (await ctx.db.select().from(imageGenJobs)).find((row) => row.id === portraitResult.jobId)
      expect((portraitJob?.requestJson as { composedPrompt: string }).composedPrompt).toContain('Composition: a shoulders-up')

      await insertDefaultLook('character_gen_language', undefined, 'black suit')
      const stylingResult = (await callTool('generate_character_image', {
        characterId: 'character_gen_language', slot: 'styling', prompt: 'Costume reference sheet',
      })) as { jobId: string }
      const stylingJob = (await ctx.db.select().from(imageGenJobs)).find((row) => row.id === stylingResult.jobId)
      expect((stylingJob?.requestJson as { prompt: string }).prompt).toContain('Appearance:short hair\nCostume and styling:black suit')
    } finally {
      if (previousLanguage === undefined) delete ctx.contentLanguage
      else ctx.contentLanguage = previousLanguage
    }
  })

  test('generate_storyboard_image truncates references to the provider cap, legend stays aligned', async () => {
    const storage = { db: ctx.db, storage: ctx.storage }
    const locImg = await storeAsset(storage, { dramaId: WS, type: 'location_image', buffer: TINY_PNG, mimeType: 'image/png' })
    const multiView = await storeAsset(storage, { dramaId: WS, type: 'location_image', buffer: TINY_PNG, mimeType: 'image/png' })
    const topView = await storeAsset(storage, { dramaId: WS, type: 'location_image', buffer: TINY_PNG, mimeType: 'image/png' })
    const a1 = await storeAsset(storage, { dramaId: WS, type: 'character_avatar', buffer: TINY_PNG, mimeType: 'image/png' })
    const s1 = await storeAsset(storage, { dramaId: WS, type: 'character_styling', buffer: TINY_PNG, mimeType: 'image/png' })
    const a2 = await storeAsset(storage, { dramaId: WS, type: 'character_avatar', buffer: TINY_PNG, mimeType: 'image/png' })
    const s2 = await storeAsset(storage, { dramaId: WS, type: 'character_styling', buffer: TINY_PNG, mimeType: 'image/png' })
    await ctx.db.insert(locations).values({ id: 'location_sb_2', dramaId: WS, name: '茶馆', imageAssetId: locImg.assetId, multiViewAssetId: multiView.assetId, topViewAssetId: topView.assetId, createdAt: 1, updatedAt: 1 })
    await ctx.db.insert(characters).values({ id: 'character_sb_2', dramaId: WS, name: '甲', color: 'amber', avatarAssetId: a1.assetId, createdAt: 1, updatedAt: 1 })
    await ctx.db.insert(characters).values({ id: 'character_sb_3', dramaId: WS, name: '乙', color: 'teal', avatarAssetId: a2.assetId, createdAt: 1, updatedAt: 1 })
    await insertDefaultLook('character_sb_2', s1.assetId)
    await insertDefaultLook('character_sb_3', s2.assetId)

    const out = (await callTool('generate_storyboard_image', {
      shotId: 'shot_sb_2', sceneId: 'scene_sb_2', prompt: '甲乙对坐',
      characterIds: ['character_sb_2', 'character_sb_3'], locationId: 'location_sb_2',
    })) as { jobId: string }
    const job = (await ctx.db.select().from(imageGenJobs)).find((row) => row.id === out.jobId)
    const request = job?.requestJson as { referenceAssetIds: string[]; composedPrompt: string }
    // fake provider 上限 4:场地主图 + 多视角 + 俯视 + 甲形象,其余参考被截断。
    expect(request.referenceAssetIds).toEqual([locImg.assetId, multiView.assetId, topView.assetId, a1.assetId])
    expect(request.composedPrompt).toContain('参考图 4:角色「甲」形象图')
    expect(request.composedPrompt).not.toContain('参考图5')
  })

  test('create_video_job forwards capability-negotiated omni ids', async () => {
    const seen: VideoGenRequest[] = []
    const probe: VideoGenProvider = {
      id: 'probe',
      capabilities: {
        modes: ['text_to_video', 'image_to_video'],
        aspectRatios: ['16:9'],
        durationRange: [3, 30],
        resolutions: ['720p'],
        maxFrames: 2,
        frameInput: 'url',
        supports: { seed: false, negativePrompt: false, watermark: false, audio: true, cameraFixed: false, lastFrame: true, keyframes: true },
        execution: 'async',
        maxKeyframes: 10,
        maxReferenceImages: 10,
        maxReferenceVideos: 5,
        maxSubjects: 7,
        maxVoices: 3,
        maxTotalImages: 10,
        maxTotalReferences: 15,
      },
      async generate(request) {
        seen.push(request)
        return { kind: 'pending', providerTaskId: 'probe_task' }
      },
      async checkTask(taskId) {
        return { kind: 'pending', providerTaskId: taskId }
      },
    }
    ctx.videoGen.providers.set('probe', probe)
    ctx.videoGen.defaultProvider = 'probe'
    const out = (await callTool('create_video_job', {
      prompt: '夜戏',
      subjectIds: ['element_1'],
      voiceIds: ['voice_1'],
      durationSeconds: 8,
    })) as { status: string }
    expect(out.status).toBe('running')
    expect(seen[0]!.subjects).toEqual([{ id: 'element_1', label: '主体 1' }])
    expect(seen[0]!.voices).toEqual([{ id: 'voice_1', label: '音色 1' }])
    expect(seen[0]!.durationSec).toBe(8)
  })

  test('preferences set/get round-trip with prefix filter', async () => {
    await callTool('set_preference', { key: 'production.aspectRatio', value: '16:9' })
    await callTool('set_preference', { key: 'production.style', value: '学院派' })
    await callTool('set_preference', { key: 'other.key', value: 1 })
    const out = (await callTool('get_preferences', { prefix: 'production.' })) as { preferences: Record<string, unknown> | { key: string; value: unknown }[] }
    const entries = Array.isArray(out.preferences)
      ? out.preferences.map((p) => [p.key, p.value])
      : Object.entries(out.preferences)
    expect(Object.fromEntries(entries)).toEqual({ 'production.aspectRatio': '16:9', 'production.style': '学院派' })
  })
})
