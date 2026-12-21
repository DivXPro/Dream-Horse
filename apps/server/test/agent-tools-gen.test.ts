import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { bytesToBase64, createDramaSession, createEpisode, productionShotImageState, snapshotRowFromSession } from '@dreamloom/script-core'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import {
  characterLookAssets,
  characterLooks,
  characters,
  dramaMembers,
  imageGenJobs,
  sets,
  props,
} from '../src/db/schema.js'
import { buildServer } from '../src/server.js'
import { registerTestDramas } from './fixtures/register-dramas.js'
import { createInjectAgentApi } from '../src/agent/tools/api.js'
import { createAssetCatalog } from '../src/agent/asset-catalog.js'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { storeAsset } from '../src/storage/assets.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { buildAgentTools } from '@dreamloom/agent-runtime/agent/tools/registry'
import { createScriptRunner } from '@dreamloom/agent-runtime/agent/script-runner'
import type { AgentToolContext } from '@dreamloom/agent-runtime/agent/tools/registry'
import type { ImageGenProvider } from '../src/imagegen/types.js'
import { ImageGenService } from '../src/imagegen/service.js'
import { listEntityImageVersions } from '../src/imagegen/history.js'
import type { VideoGenProvider, VideoGenRequest } from '../src/videogen/types.js'
import {
  defaultLookId,
  defaultReferenceAssetRowId,
  defaultThreeViewAssetRowId,
  readDefaultLook,
} from '../src/entities/looks.js'

const WS = 'dreamloom'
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
let app: FastifyInstance
let publishedKinds: string[][]
let tmp: string

async function callTool(name: string, input: unknown, context = ctx) {
  const tools = buildAgentTools(context)
  const tool = tools[name]
  if (!tool?.execute) throw new Error(`tool ${name} has no execute`)
  // ai v7: ToolExecutionOptions carries a required `context` field.
  return tool.execute(input as never, { toolCallId: 't', messages: [], context: {} })
}

function imageService() {
  return new ImageGenService({
    db: app.db,
    storage: app.storage,
    config: app.imageGen,
    events: app.events,
  })
}

async function advanceImages(): Promise<void> {
  await imageService().advanceRunningJobs()
}

beforeAll(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'pi-gen-'))
  app = await buildServer({
    dbPath: join(tmp, 'app.db'),
    assetStorage: createLocalObjectStorage(join(tmp, 'assets')),
    imageGen: { providers: new Map([['fake', fakeImageProvider()]]), defaultProvider: 'fake' },
  })
  await registerTestDramas(app, [WS])
  publishedKinds = []
  app.events.subscribe(WS, (event) => publishedKinds.push(event.kinds))
  ctx = {
    agentApi: createInjectAgentApi(app, WS),
    listAssets: createAssetCatalog(app.db, WS, LOCAL_USER_ID),
    locale: 'zh-CN',
  }
})
afterAll(async () => {
  await app.close()
  rmSync(tmp, { recursive: true, force: true })
})

const insertCharacter = (id: string) =>
  app.db.insert(characters).values({ id, dramaId: WS, name: '阿黎', color: 'slate', createdAt: 1, updatedAt: 1 })
const insertSet = (id: string) =>
  app.db.insert(sets).values({ id, dramaId: WS, name: '旧货码头', createdAt: 1, updatedAt: 1 })
const insertProp = (id: string) =>
  app.db.insert(props).values({ id, dramaId: WS, name: '青铜罗经', createdAt: 1, updatedAt: 1 })
async function saveTestPortrait(characterId: string) {
  const { assetId } = await storeAsset({ db: app.db, storage: app.storage }, {
    dramaId: WS, type: 'character_avatar', buffer: TINY_PNG, mimeType: 'image/png',
  })
  await app.db.update(characters).set({ avatarAssetId: assetId }).where(eq(characters.id, characterId))
  return assetId
}

async function insertDefaultLook(characterId: string, referenceAssetId?: string, stylingNote?: string) {
  const lookId = defaultLookId(characterId)
  await app.db.insert(characterLooks).values({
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
    await app.db.insert(characterLookAssets).values({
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
  test('generation and preference writes honor the delegated drama role', async () => {
    await insertSet('set_readonly')
    await app.db.insert(dramaMembers).values({
      dramaId: WS, userId: 'reader', role: 'viewer', createdAt: 1,
    })
    const viewer = {
      ...ctx,
      agentApi: createInjectAgentApi(app, WS, {
        principal: { userId: 'reader', actorType: 'user', scopes: ['drama:read'] },
      }),
    }
    await expect(callTool('generate_set_image', { setId: 'set_readonly', prompt: 'empty set' }, viewer))
      .rejects.toThrow(/403/)
    await expect(callTool('generate_character_image', { characterId: 'character_readonly', slot: 'styling' }, viewer))
      .rejects.toThrow(/403/)
    await expect(callTool('replace_entity_image', {
      entityId: 'set_readonly', slot: 'set_scout', assetId: 'asset_readonly',
    }, viewer)).rejects.toThrow(/403/)
    await expect(callTool('set_preference', { key: 'readonly', value: true }, viewer))
      .rejects.toThrow(/403/)
  })

  test('list_assets scopes an unfiltered list to the current drama and its members', async () => {
    const otherDrama = 'other-drama'
    await registerTestDramas(app, [otherDrama])
    const own = await storeAsset(
      { db: app.db, storage: app.storage },
      { dramaId: WS, type: 'set_image', mimeType: 'image/png', buffer: TINY_PNG },
    )
    const other = await storeAsset(
      { db: app.db, storage: app.storage },
      { dramaId: otherDrama, type: 'set_image', mimeType: 'image/png', buffer: TINY_PNG },
    )

    const viewer = { ...ctx, listAssets: createAssetCatalog(app.db, WS, 'asset-viewer') }
    await expect(callTool('list_assets', {}, viewer)).rejects.toThrow(/drama not found/)
    await app.db.insert(dramaMembers).values({
      dramaId: WS, userId: 'asset-viewer', role: 'viewer', createdAt: 1,
    })
    const listed = await callTool('list_assets', {}, viewer) as { assets: { id: string }[] }
    const ids = listed.assets.map(({ id }) => id)
    expect(ids).toContain(own.assetId)
    expect(ids).not.toContain(other.assetId)
  })

  test('reads original image bytes through the agent API and rejects foreign or non-image assets', async () => {
    const otherDrama = 'other-asset-drama'
    await registerTestDramas(app, [otherDrama])
    const own = await storeAsset(
      { db: app.db, storage: app.storage },
      { dramaId: WS, type: 'set_image', mimeType: 'image/png', buffer: TINY_PNG },
    )
    const other = await storeAsset(
      { db: app.db, storage: app.storage },
      { dramaId: otherDrama, type: 'set_image', mimeType: 'image/png', buffer: TINY_PNG },
    )
    const video = await storeAsset(
      { db: app.db, storage: app.storage },
      { dramaId: WS, type: 'production_video', mimeType: 'video/mp4', buffer: Buffer.from('video') },
    )

    const read = await ctx.agentApi.readAssetContent(own.assetId)
    expect(read).toMatchObject({
      ok: true,
      value: { mimeType: 'image/png', data: TINY_PNG },
    })
    await expect(ctx.agentApi.readAssetContent(other.assetId)).resolves.toMatchObject({
      ok: false,
      status: 404,
    })
    await expect(ctx.agentApi.readAssetContent(video.assetId)).resolves.toMatchObject({
      ok: false,
      status: 415,
    })
  })

  test.each(['image', 'video'])('get_job_status reports a missing %s job', async (kind) => {
    await expect(callTool('get_job_status', { kind, jobId: 'missing_job' })).resolves.toEqual({ found: false })
  })

  test('list_image_providers advertises capabilities', async () => {
    const out = (await callTool('list_image_providers', {})) as { providers: { id: string }[]; defaultProvider: string }
    expect(out.providers.map((p) => p.id)).toEqual(['fake'])
    expect(out.defaultProvider).toBe('fake')
  })

  test('set and storyboard image tools declare empty-scene and people policies', () => {
    const tools = buildAgentTools(ctx)
    expect(tools['generate_set_image']?.description).toContain('无角色空镜')
    expect(tools['generate_set_image']?.description).toContain('布局简洁清晰')
    expect(tools['generate_storyboard_image']?.description).toContain('背景角色')
    expect(tools['generate_storyboard_image']?.description).toContain('剧情、布景和时间')
  })

  test('raw create_image_job is no longer exposed to the agent', () => {
    const tools = buildAgentTools(ctx)
    expect(tools['create_image_job']).toBeUndefined()
  })

  test('generate_character_image(avatar) fills avatarAssetId on completion and broadcasts', async () => {
    await insertCharacter('character_gen_1')
    await app.db
      .update(characters)
      .set({ appearance: '码头边的少女,晨雾' })
      .where(eq(characters.id, 'character_gen_1'))
    await insertDefaultLook('character_gen_1', undefined, '不应进入形象图的红色斗篷')
    const out = (await callTool('generate_character_image', {
      characterId: 'character_gen_1',
      slot: 'avatar',
      prompt: '不应进入形象图的红色斗篷',
    })) as { jobId: string; status: string; applied: boolean }
    expect(out.status).toBe('queued')
    expect(out.applied).toBe(false)
    await advanceImages()

    const row = (await app.db.select().from(characters).where(eq(characters.id, 'character_gen_1')))[0]
    expect(row?.avatarAssetId).toMatch(/^asset_/)
    expect(publishedKinds).toContainEqual(['characters'])
    const job = (await app.db.select().from(imageGenJobs)).find((r) => r.id === out.jobId)
    const request = job?.requestJson as { prompt: string }
    expect(request.prompt).toBe('码头边的少女,晨雾')
    expect(request.prompt).not.toContain('红色斗篷')
  })

  test('generate_character_image(styling) remains a compatibility alias for direct three-view generation', async () => {
    const characterId = 'character_gen_styling'
    await insertCharacter(characterId)
    const avatarAssetId = await saveTestPortrait(characterId)
    await app.db
      .update(characters)
      .set({ appearance: '清瘦少年,眉眼锋利,短寸黑发\n[呈现] 纯色背景，头肩特写，衣着得体。' })
      .where(eq(characters.id, characterId))
    await insertDefaultLook(characterId, undefined, '窄袖劲装,皮质护腕,银灰腰封')
    const out = (await callTool('generate_character_image', {
      characterId,
      slot: 'styling',
      prompt: '三视图定妆照,纯色背景',
    })) as { jobId: string; status: string; applied: boolean }
    expect(out.status).toBe('queued')
    expect(out.applied).toBe(false)
    await advanceImages()
    const look = await readDefaultLook(app.db, WS, characterId)
    expect(look?.assets).toEqual([expect.objectContaining({ role: 'three_view', assetId: expect.stringMatching(/^asset_/) })])

    const job = (await app.db.select().from(imageGenJobs)).find((r) => r.id === out.jobId)
    const request = job?.requestJson as {
      prompt: string
      referenceAssetIds: string[]
      size: { width: number; height: number }
    }
    expect(request.prompt).toContain('从左到右依次为正面、侧面、背面')
    expect(request.prompt).toContain('形象描述:清瘦少年,眉眼锋利,短寸黑发')
    expect(request.prompt).toContain('服化道描述:窄袖劲装,皮质护腕,银灰腰封')
    expect(request.prompt).not.toContain('头肩特写')
    expect(request.prompt).not.toContain('三视图定妆照')
    expect(request.referenceAssetIds).toEqual([avatarAssetId])
    expect(request.size).toEqual({ width: 1536, height: 1024 })
  })

  test.each([
    ['zh-CN', '正面、侧面、背面'],
    ['en', 'front, side, and back'],
    ['ja', '正面・側面・背面'],
    ['ru', 'спереди, сбоку и сзади'],
    ['ko', '정면, 측면, 후면'],
  ] as const)('three-view prompts specify the same three angles in %s', async (contentLanguage, angles) => {
    const characterId = `character_gen_three_${contentLanguage}`
    await insertCharacter(characterId)
    await saveTestPortrait(characterId)
    const result = await app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/image-gen/character-look-jobs`,
      payload: { characterId, kind: 'three_view', contentLanguage },
    })
    expect(result.statusCode).toBe(200)
    expect(result.json().job.request).toMatchObject({
      prompt: expect.stringContaining(angles),
      size: { width: 1536, height: 1024 },
    })
    await advanceImages()
  })

  test('generate_character_image(three_view) uses the portrait and leaves an existing front reference in place', async () => {
    const characterId = 'character_gen_three_view'
    await insertCharacter(characterId)
    const avatarAssetId = await saveTestPortrait(characterId)
    const front = await storeAsset({ db: app.db, storage: app.storage }, {
      dramaId: WS, type: 'character_styling', buffer: TINY_PNG, mimeType: 'image/png',
    })
    await insertDefaultLook(characterId, front.assetId)

    const { jobId } = await callTool('generate_character_image', { characterId, slot: 'three_view' }) as { jobId: string }
    await advanceImages()

    const job = (await app.db.select().from(imageGenJobs).where(eq(imageGenJobs.id, jobId)))[0]!
    expect(job.status).toBe('succeeded')
    expect(job.requestJson).toMatchObject({
      prompt: expect.stringContaining('从左到右依次为正面、侧面、背面'),
      referenceAssetIds: [avatarAssetId],
      size: { width: 1536, height: 1024 },
    })
    const { prompt } = job.requestJson as { prompt: string }
    expect(prompt).toContain('共用连续的纯色背景')
    expect(prompt).toContain('无分隔线')
    const look = await readDefaultLook(app.db, WS, characterId)
    expect(look?.assets.find((asset) => asset.role === 'reference')?.assetId).toBe(front.assetId)
    const threeViewAssetId = look?.assets.find((asset) => asset.role === 'three_view')?.assetId
    expect(threeViewAssetId).toMatch(/^asset_/)
    expect(job.assetIdsJson).toEqual([threeViewAssetId])
  })

  test.each(['styling', 'three_view'] as const)('character look generation scopes conflicting source material for %s', async (kind) => {
    const characterId = `character_gen_conflicting_${kind}`
    const stylingDetails = 'Rolled hoodie sleeves and new sneakers. One arm around his girlfriend while leaning on the car roof.'
    const stylingNote = `${'A matte wool finish. '.repeat(155)}${stylingDetails}`
    await insertCharacter(characterId)
    const avatarAssetId = await saveTestPortrait(characterId)
    const front = await storeAsset({ db: app.db, storage: app.storage }, {
      dramaId: WS, type: 'character_styling', buffer: TINY_PNG, mimeType: 'image/png',
    })
    await insertDefaultLook(characterId, front.assetId, stylingNote)
    const providerSpy = vi.spyOn(app.imageGen.providers.get('fake')!, 'generate')

    try {
      const response = await app.inject({
        method: 'POST',
        url: `/api/dramas/${WS}/image-gen/character-look-jobs`,
        payload: { characterId, kind, contentLanguage: 'en' },
      })
      expect(response.statusCode).toBe(200)
      expect(response.json().job.request.referenceAssetIds).toEqual([avatarAssetId])
      await advanceImages()
      expect(providerSpy).toHaveBeenCalledTimes(1)
      const prompt = providerSpy.mock.calls[0]![0].prompt
      expect(prompt).toContain(stylingNote)
      // MiniMax sends only the first 1500 characters.
      const constraint = prompt.slice(0, Math.min(1500, prompt.indexOf(stylingNote)))
      expect(constraint).toMatch(/(?:omit|exclude) other people, vehicles, furniture, scenery, (?:and )?story props/i)
      expect(constraint).toMatch(/(?:descriptions?|notes?) and (?:the )?reference image/i)
      expect(constraint).toContain('the same character in every view')
      expect(constraint).toContain('personal assistive devices')
      expect(constraint).toContain('poses that depend on them, even if they appear in the source material')
      expect(constraint).toContain('front, side, and back')
      expect(prompt.length).toBeGreaterThan(4000)
      expect((await readDefaultLook(app.db, WS, characterId))?.stylingNote).toBe(stylingNote)
    } finally {
      providerSpy.mockRestore()
    }
  })

  test('the character look route requires a portrait before submitting a three-view job', async () => {
    const characterId = 'character_gen_no_portrait'
    await insertCharacter(characterId)
    const result = await app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/image-gen/character-look-jobs`,
      payload: { characterId, kind: 'three_view' },
    })
    expect(result.statusCode).toBe(400)
    expect(result.json()).toMatchObject({ error: { code: 'REFERENCE_REQUIRED', message: expect.stringContaining('portrait') } })
  })

  const submitLegacyLookJob = (characterId: string, role: 'reference' | 'three_view', referenceAssetId: string) =>
    imageService().createJob(WS, {
      prompt: 'Legacy look',
      mode: 'image_to_image',
      targetAssetType: 'character_styling',
      referenceAssetIds: [referenceAssetId],
      binding: { entity: 'character', entityId: characterId, field: 'lookAsset', lookAssetRole: role },
    })

  test('only legacy front-based requests wait for a pending front costume job', async () => {
    const characterId = 'character_gen_front_in_progress'
    await insertCharacter(characterId)
    const avatarAssetId = await saveTestPortrait(characterId)
    const oldFront = await storeAsset({ db: app.db, storage: app.storage }, {
      dramaId: WS, type: 'character_styling', buffer: TINY_PNG, mimeType: 'image/png',
    })
    await insertDefaultLook(characterId, oldFront.assetId)
    const { id: jobId } = await submitLegacyLookJob(characterId, 'reference', avatarAssetId)
    const submit = (generic = true) => app.inject({
      method: 'POST',
      url: `/api/dramas/${WS}/image-gen/${generic ? 'jobs' : 'character-look-jobs'}`,
      payload: generic ? {
        prompt: '三视图', mode: 'image_to_image', targetAssetType: 'character_styling',
        referenceAssetIds: [oldFront.assetId],
        binding: { entity: 'character', entityId: characterId, field: 'lookAsset', lookAssetRole: 'three_view' },
      } : { characterId, kind: 'three_view' },
    })
    const expectBlocked = async (response: Awaited<ReturnType<typeof submit>>) => {
      expect(response.statusCode).toBe(409)
      expect(response.json()).toMatchObject({ error: { code: 'REFERENCE_IN_PROGRESS', blockingJobId: jobId } })
    }
    await expectBlocked(await submit())
    let finishGeneration!: () => void
    let finishUpload!: () => void
    const generation = new Promise<void>((resolve) => { finishGeneration = resolve })
    const upload = new Promise<void>((resolve) => { finishUpload = resolve })
    const provider = app.imageGen.providers.get('fake')!
    const generate = provider.generate.bind(provider)
    const providerSpy = vi.spyOn(provider, 'generate').mockImplementationOnce(async (request) => {
      await generation
      return generate(request)
    })
    const put = app.storage.put.bind(app.storage)
    const storageSpy = vi.spyOn(app.storage, 'put').mockImplementationOnce(async (...args) => {
      await upload
      await put(...args)
    })
    const worker = advanceImages()
    try {
      await vi.waitFor(() => expect(providerSpy).toHaveBeenCalled())
      expect((await imageService().getJob(WS, jobId))?.status).toBe('running')
      await expectBlocked(await submit())

      finishGeneration()
      await vi.waitFor(() => expect(storageSpy).toHaveBeenCalled())
      expect((await imageService().getJob(WS, jobId))?.status).toBe('finalizing')
      await expectBlocked(await submit())
      const direct = await submit(false)
      expect(direct.statusCode).toBe(200)
      expect(direct.json().job.request.referenceAssetIds).toEqual([avatarAssetId])
    } finally {
      finishGeneration()
      finishUpload()
      await worker
      providerSpy.mockRestore()
      storageSpy.mockRestore()
    }

    const finished = await imageService().getJob(WS, jobId)
    expect(finished?.status).toBe('succeeded')
    expect(finished?.assetIds?.[0]).not.toBe(oldFront.assetId)
    await advanceImages()
    expect((await readDefaultLook(app.db, WS, characterId))?.assets.map(({ role }) => role)).toEqual(['reference', 'three_view'])
  })

  test('a queued three-view never starts on the old front if a new front job is submitted', async () => {
    const characterId = 'character_gen_queued_three_view'
    await insertCharacter(characterId)
    const avatarAssetId = await saveTestPortrait(characterId)
    const oldFront = await storeAsset({ db: app.db, storage: app.storage }, {
      dramaId: WS, type: 'character_styling', buffer: TINY_PNG, mimeType: 'image/png',
    })
    await insertDefaultLook(characterId, oldFront.assetId)
    const threeView = await submitLegacyLookJob(characterId, 'three_view', oldFront.assetId)
    await submitLegacyLookJob(characterId, 'reference', avatarAssetId)
    await advanceImages()

    expect(await imageService().getJob(WS, threeView.id)).toMatchObject({
      status: 'failed', error: { code: 'REFERENCE_IN_PROGRESS' },
    })
    expect((await readDefaultLook(app.db, WS, characterId))?.assets.map(({ role }) => role)).toEqual(['reference'])
  })

  test.each([
    { phase: 'loading its reference' },
    { phase: 'waiting on the provider' },
  ])('a direct three-view cannot use an outdated portrait while $phase', async ({ phase }) => {
    const characterId = `character_gen_overlap_${phase.replaceAll(' ', '_')}`
    await insertCharacter(characterId)
    await saveTestPortrait(characterId)
    const oldFront = await storeAsset({ db: app.db, storage: app.storage }, {
      dramaId: WS, type: 'character_styling', buffer: TINY_PNG, mimeType: 'image/png',
    })
    await insertDefaultLook(characterId, oldFront.assetId)
    const threeView = await callTool('generate_character_image', { characterId, slot: 'three_view' }) as { jobId: string }

    let releaseThreeView!: () => void
    const paused = new Promise<void>((resolve) => { releaseThreeView = resolve })
    const provider = app.imageGen.providers.get('fake')!
    const generate = provider.generate.bind(provider)
    const providerSpy = vi.spyOn(provider, 'generate')
    const read = app.storage.get.bind(app.storage)
    const storageSpy = vi.spyOn(app.storage, 'get')
    if (phase === 'loading its reference') {
      storageSpy.mockImplementationOnce(async (assetId) => {
        const bytes = await read(assetId)
        await paused
        return bytes
      })
    } else {
      providerSpy.mockImplementationOnce(async (request) => {
        await paused
        return generate(request)
      })
    }

    const worker = advanceImages()
    try {
      if (phase === 'loading its reference') {
        await vi.waitFor(() => expect(storageSpy).toHaveBeenCalled())
      } else {
        await vi.waitFor(() => expect(providerSpy).toHaveBeenCalled())
      }
      await saveTestPortrait(characterId)
      releaseThreeView()
      await worker
      if (phase === 'loading its reference') expect(providerSpy).not.toHaveBeenCalled()
      expect(await imageService().getJob(WS, threeView.jobId)).toMatchObject({
        status: 'failed', error: { code: 'REFERENCE_CHANGED' },
      })
      expect((await readDefaultLook(app.db, WS, characterId))?.assets.map(({ role }) => role)).toEqual(['reference'])
    } finally {
      releaseThreeView()
      await worker
      providerSpy.mockRestore()
      storageSpy.mockRestore()
      await advanceImages()
    }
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

  test('generate_set_image defaults to a single scout image even with a legacy top-view prompt', async () => {
    await insertSet('set_gen_1')
    const out = (await callTool('generate_set_image', {
      setId: 'set_gen_1',
      prompt: '只画正俯视平面结构',
    })) as { jobId: string; status: string; applied: boolean }
    expect(out.status).toBe('queued')
    expect(out.applied).toBe(false)
    await advanceImages()

    const row = (await app.db.select().from(sets).where(eq(sets.id, 'set_gen_1')))[0]
    expect(row?.imageAssetId).toMatch(/^asset_/)
    const [job] = await app.db.select().from(imageGenJobs).where(eq(imageGenJobs.id, out.jobId))
    const { prompt } = job?.requestJson as { prompt: string }
    expect(prompt).toContain('不出现任何角色')
    expect(prompt).toContain('单张')
    expect(prompt).not.toContain('只画正俯视平面结构')
    expect(publishedKinds).toContainEqual(['sets'])

    const status = (await callTool('get_job_status', { kind: 'image', jobId: out.jobId })) as { status: string; assetIds: string[] | null }
    expect(status.status).toBe('succeeded')
    expect(status.assetIds?.[0]).toBe(row?.imageAssetId)
    const assets = (await callTool('list_assets', { type: 'set_image' })) as { assets: { id: string; url: string }[] }
    expect(assets.assets.map((a) => a.id)).toContain(row?.imageAssetId)
  })

  test('generate_set_image forwards a custom description and 3D still references', async () => {
    const setId = 'set_gen_from_3d'
    await insertSet(setId)
    const { assetId: stillAssetId } = await storeAsset({ db: app.db, storage: app.storage }, {
      dramaId: WS, type: 'production_image', mimeType: 'image/png', buffer: TINY_PNG,
    })
    const output = (await callTool('generate_set_image', {
      setId,
      description: '参照 3D 场景静帧生成堪景空镜，补充晨雾和潮湿反光。',
      referenceAssetIds: [stillAssetId],
    })) as { jobId: string; status: string }
    expect(output.status).toBe('queued')
    const [job] = await app.db.select().from(imageGenJobs).where(eq(imageGenJobs.id, output.jobId))
    const request = job?.requestJson as {
      prompt: string
      mode: string
      referenceAssetIds: string[]
      entityGeneration: { description: string; referenceAssetIds: string[] }
    }
    expect(request.mode).toBe('image_to_image')
    expect(request.referenceAssetIds).toEqual([stillAssetId])
    expect(request.prompt).toContain('晨雾和潮湿反光')
    expect(request.entityGeneration).toEqual({
      description: '参照 3D 场景静帧生成堪景空镜，补充晨雾和潮湿反光。',
      referenceAssetIds: [stillAssetId],
    })
  })

  test('generate_set_image top_view and multi_view use the required source images and keep the scout', async () => {
    const setId = 'set_gen_derived'
    await insertSet(setId)
    const { assetId: scout } = await storeAsset({ db: app.db, storage: app.storage }, {
      dramaId: WS, type: 'set_image', mimeType: 'image/png', buffer: TINY_PNG,
    })
    const { assetId: uploadedMulti } = await storeAsset({ db: app.db, storage: app.storage }, {
      dramaId: WS, type: 'set_image', mimeType: 'image/png', buffer: TINY_PNG,
    })
    await app.db.update(sets).set({ imageAssetId: scout, multiViewAssetId: uploadedMulti }).where(eq(sets.id, setId))
    await expect(callTool('generate_set_image', { setId, slot: 'multi_view' })).rejects.toThrow(/俯视布局图/)

    const topJob = await callTool('generate_set_image', { setId, slot: 'top_view' }) as { jobId: string }
    await advanceImages()
    const [afterTop] = await app.db.select().from(sets).where(eq(sets.id, setId))
    const top = afterTop?.topViewAssetId
    expect(top).toMatch(/^asset_/)
    expect(afterTop?.multiViewAssetId).toBe(uploadedMulti)
    const [submittedTop] = await app.db.select().from(imageGenJobs).where(eq(imageGenJobs.id, topJob.jobId))
    expect(submittedTop?.requestJson).toMatchObject({
      prompt: expect.stringContaining('正俯视'),
      referenceAssetIds: [scout],
      binding: { field: 'topViewAssetId' },
    })

    const multiJob = await callTool('generate_set_image', { setId, slot: 'multi_view' }) as { jobId: string }
    await advanceImages()
    const [submittedMulti] = await app.db.select().from(imageGenJobs).where(eq(imageGenJobs.id, multiJob.jobId))
    expect(submittedMulti?.requestJson).toMatchObject({
      prompt: expect.stringContaining('全景、正面、侧面、俯视'),
      referenceAssetIds: [scout, top],
      binding: { field: 'multiViewAssetId' },
    })
    const [afterMulti] = await app.db.select().from(sets).where(eq(sets.id, setId))
    expect(afterMulti).toMatchObject({ imageAssetId: scout, topViewAssetId: top, multiViewAssetId: expect.stringMatching(/^asset_/) })
  })

  test('generate_set_image without a configured provider surfaces a tool error', async () => {
    await insertSet('set_gen_2')
    await expect(
      callTool('generate_set_image', { setId: 'set_gen_2', prompt: 'x', provider: 'nope' }),
    ).rejects.toThrow(/provider/i)
  })

  test('generate_prop_image composes a single prop sheet from saved details', async () => {
    await insertProp('prop_gen_1')
    await app.db.update(props).set({ description: '边缘有磨损' }).where(eq(props.id, 'prop_gen_1'))
    const out = (await callTool('generate_prop_image', {
      propId: 'prop_gen_1',
      prompt: '生成三个角度拼图',
    })) as { jobId: string; status: string; applied: boolean }
    expect(out.status).toBe('queued')
    expect(out.applied).toBe(false)
    await advanceImages()

    const row = (await app.db.select().from(props).where(eq(props.id, 'prop_gen_1')))[0]
    expect(row?.imageAssetId).toMatch(/^asset_/)
    const [job] = await app.db.select().from(imageGenJobs).where(eq(imageGenJobs.id, out.jobId))
    const { prompt } = job?.requestJson as { prompt: string }
    expect(prompt).toContain('单个道具')
    expect(prompt).toContain('青铜罗经')
    expect(prompt).toContain('边缘有磨损')
    expect(prompt).not.toContain('生成三个角度拼图')
    expect(publishedKinds).toContainEqual(['props'])

    const assets = (await callTool('list_assets', { type: 'prop_image' })) as { assets: { id: string }[] }
    expect(assets.assets.map((item) => item.id)).toContain(row?.imageAssetId)
  })

  test('replace_entity_image reuses a saved image as a costume reference without creating a generation job', async () => {
    const characterId = 'character_replace_look'
    await insertCharacter(characterId)
    const storage = { db: app.db, storage: app.storage }
    const front = await storeAsset(storage, { dramaId: WS, type: 'character_styling', mimeType: 'image/png', buffer: TINY_PNG })
    const threeView = await storeAsset(storage, { dramaId: WS, type: 'character_styling', mimeType: 'image/png', buffer: TINY_PNG })
    const replacement = await storeAsset(storage, { dramaId: WS, type: 'production_image', mimeType: 'image/png', buffer: TINY_PNG })
    await insertDefaultLook(characterId, front.assetId, '黑色外套')
    await app.db.insert(characterLookAssets).values({
      id: defaultThreeViewAssetRowId(characterId), dramaId: WS, lookId: defaultLookId(characterId),
      assetId: threeView.assetId, role: 'three_view', sortOrder: 1, createdAt: 1,
    })
    const otherThreeView = await storeAsset(storage, { dramaId: WS, type: 'character_styling', mimeType: 'image/png', buffer: TINY_PNG })
    await app.db.insert(characterLookAssets).values({
      id: 'lookasset_extra_3v', dramaId: WS, lookId: defaultLookId(characterId),
      assetId: otherThreeView.assetId, role: 'three_view', sortOrder: 2, createdAt: 1,
    })
    const jobsBefore = await app.db.select({ id: imageGenJobs.id }).from(imageGenJobs)
    const command = { entityId: characterId, slot: 'character_styling', assetId: replacement.assetId }
    await expect(callTool('replace_entity_image', command)).resolves.toMatchObject({ assetId: replacement.assetId })
    await expect(callTool('replace_entity_image', command)).resolves.toMatchObject({ assetId: replacement.assetId })
    const look = await readDefaultLook(app.db, WS, characterId)
    expect(look?.stylingNote).toBe('黑色外套')
    expect(look?.assets).toEqual([
      { assetId: replacement.assetId, role: 'reference', sortOrder: 0 },
      { assetId: threeView.assetId, role: 'three_view', sortOrder: 1 },
      { assetId: otherThreeView.assetId, role: 'three_view', sortOrder: 2 },
    ])
    const versions = await listEntityImageVersions(app.db, WS, 'character', characterId)
    expect(new Set(versions.filter((v) => v.slot === 'character_styling').map((v) => v.assetId)))
      .toEqual(new Set([front.assetId, replacement.assetId]))
    expect(await app.db.select({ id: imageGenJobs.id }).from(imageGenJobs)).toEqual(jobsBefore)
  })

  test('replace_entity_image rejects images from another drama', async () => {
    const otherDrama = 'replacement-other-drama'
    await registerTestDramas(app, [otherDrama])
    await insertProp('prop_replace_foreign')
    const { assetId } = await storeAsset({ db: app.db, storage: app.storage }, {
      dramaId: otherDrama, type: 'prop_image', mimeType: 'image/png', buffer: TINY_PNG,
    })
    await expect(callTool('replace_entity_image', {
      entityId: 'prop_replace_foreign', slot: 'prop', assetId,
    })).rejects.toThrow(/Image asset not found/)
    const [prop] = await app.db.select().from(props).where(eq(props.id, 'prop_replace_foreign'))
    expect(prop?.imageAssetId).toBeNull()
  })

  test('generate_prop_image rejects an unknown prop', async () => {
    await expect(
      callTool('generate_prop_image', { propId: 'prop_nope', prompt: 'x' }),
    ).rejects.toThrow(/not found/)
  })

  test('generate_storyboard_image resolves reference images with a legend and binds the shot', async () => {
    // 参考资产必须真实存在(createJob 校验):布景堪景图 + 角色形象/定妆。
    const storage = { db: app.db, storage: app.storage }
    const locImg = await storeAsset(storage, { dramaId: WS, type: 'set_image', buffer: TINY_PNG, mimeType: 'image/png' })
    const multiView = await storeAsset(storage, { dramaId: WS, type: 'set_image', buffer: TINY_PNG, mimeType: 'image/png' })
    const avatar = await storeAsset(storage, { dramaId: WS, type: 'character_avatar', buffer: TINY_PNG, mimeType: 'image/png' })
    const threeView = await storeAsset(storage, { dramaId: WS, type: 'character_styling', buffer: TINY_PNG, mimeType: 'image/png' })
    await app.db.insert(sets).values({ id: 'set_sb_1', dramaId: WS, name: '旧货码头', imageAssetId: locImg.assetId, multiViewAssetId: multiView.assetId, createdAt: 1, updatedAt: 1 })
    await app.db.insert(characters).values({
      id: 'character_sb_1', dramaId: WS, name: '老周', color: 'sage',
      avatarAssetId: avatar.assetId, createdAt: 1, updatedAt: 1,
    })
    await insertDefaultLook('character_sb_1')
    await app.db.insert(characterLookAssets).values({
      id: defaultThreeViewAssetRowId('character_sb_1'), dramaId: WS, lookId: defaultLookId('character_sb_1'),
      assetId: threeView.assetId, role: 'three_view', sortOrder: 1, createdAt: 1,
    })

    const out = (await callTool('generate_storyboard_image', {
      shotId: 'shot_sb_1',
      sceneId: 'scene_sb_1',
      prompt: '老周提灯穿过集装箱迷宫',
      characterIds: ['character_sb_1'],
      setId: 'set_sb_1',
    })) as { jobId: string; status: string; applied: boolean }
    expect(out.status).toBe('queued')
    await advanceImages()

    const status = (await callTool('get_job_status', { kind: 'image', jobId: out.jobId })) as { status: string }
    expect(status.status).toBe('succeeded')
    const job = (await app.db.select().from(imageGenJobs)).find((row) => row.id === out.jobId)
    const request = job?.requestJson as {
      refId: string
      referenceAssetIds: string[]
      binding: unknown
      composedPrompt: string
    }
    expect(request.refId).toBe('shot_sb_1')
    expect(request.referenceAssetIds).toEqual([locImg.assetId, multiView.assetId, avatar.assetId, threeView.assetId])
    expect(request.binding).toEqual({ entity: 'shot', entityId: 'shot_sb_1', sceneId: 'scene_sb_1' })
    expect(request.composedPrompt).toContain('参考图 1:布景「旧货码头」堪景图')
    expect(request.composedPrompt).toContain('参考图 2:布景「旧货码头」多视角图(空间结构与机位关系参考)')
    expect(request.composedPrompt).toContain('参考图 3:角色「老周」形象图')
    expect(request.composedPrompt).toContain('参考图 4:角色「老周」三视图')
    expect(request.composedPrompt).toContain('每个角色在镜头画面中只出现一次')
    expect(request.composedPrompt).toContain('规划说明:布景多视角图仅作空间参考；输出一个单一镜头画面，不要生成多宫格或多视角拼图。')
    // shot 在客户端 CRDT,服务端只广播 assets 事件(回填由客户端监听完成)。
    expect(publishedKinds).toContainEqual(['assets'])
  })

  test('storyboard generation sends chat, previous-shot and library images to the provider in reference order', async () => {
    const session = await new AgentSessionsStore(app.db).create(WS, LOCAL_USER_ID)
    const attachment = await app.agentAttachments.upload(
      { dramaId: WS, userId: LOCAL_USER_ID, sessionId: session.id },
      { originalName: 'blocking.png', mimeType: 'image/png', data: TINY_PNG },
    )
    const previous = Buffer.concat([TINY_PNG, Buffer.from('previous shot')])
    const library = Buffer.concat([TINY_PNG, Buffer.from('library image')])
    const layout = Buffer.concat([TINY_PNG, Buffer.from('set layout')])
    const storage = { db: app.db, storage: app.storage }
    const { assetId: previousId } = await storeAsset(storage, {
      dramaId: WS, type: 'storyboard_shot', mimeType: 'image/png', buffer: previous,
    })
    const { assetId: libraryId } = await storeAsset(storage, {
      dramaId: WS, type: 'set_image', mimeType: 'image/png', buffer: library,
    })
    const { assetId: layoutId } = await storeAsset(storage, {
      dramaId: WS, type: 'set_image', mimeType: 'image/png', buffer: layout,
    })
    await app.db.insert(sets).values({
      id: 'set_selected_refs', dramaId: WS, name: '码头',
      imageAssetId: libraryId, topViewAssetId: layoutId, createdAt: 1, updatedAt: 1,
    })
    await insertCharacter('character_selected_refs')
    await saveTestPortrait('character_selected_refs')

    const provider = vi.spyOn(app.imageGen.providers.get('fake')!, 'generate')
    try {
      const { jobId } = await callTool('generate_storyboard_image', {
        shotId: 'shot_reference_target', sceneId: 'scene_reference_target', prompt: '雨中的码头',
        characterIds: ['character_selected_refs'], setId: 'set_selected_refs',
        attachmentReferences: [{ attachmentId: attachment.id, purpose: '站位' }],
        assetReferences: [{ assetId: previousId, purpose: '上一镜的光线' }, { assetId: libraryId, purpose: '码头材质' }],
      }, { ...ctx, sessionId: session.id }) as { jobId: string }
      await advanceImages()

      expect(provider).toHaveBeenCalledWith(expect.objectContaining({
        mode: 'image_to_image',
        references: [TINY_PNG, previous, library, layout].map((data) => ({ mimeType: 'image/png', data })),
        prompt: expect.stringMatching(/参考图 1:.*站位[\s\S]*参考图 2:.*上一镜的光线[\s\S]*参考图 3:.*码头材质[\s\S]*参考图 4:.*俯视布局图/),
      }))
      const response = await app.inject({ url: `/api/dramas/${WS}/image-gen/jobs/${jobId}` })
      expect(response.json().job).toMatchObject({
        status: 'succeeded',
        assetIds: [expect.any(String)],
        request: { binding: { entity: 'shot', entityId: 'shot_reference_target', sceneId: 'scene_reference_target' } },
      })
      expect(response.body).not.toContain(attachment.id)
    } finally {
      provider.mockRestore()
    }
  })

  test('rejects attachments outside the current chat and non-image references before queuing', async () => {
    const sessions = new AgentSessionsStore(app.db)
    const current = await sessions.create(WS, LOCAL_USER_ID)
    const other = await sessions.create(WS, LOCAL_USER_ID)
    const scope = { dramaId: WS, userId: LOCAL_USER_ID }
    const foreign = await app.agentAttachments.upload(
      { ...scope, sessionId: other.id },
      { originalName: 'other.png', mimeType: 'image/png', data: TINY_PNG },
    )
    const text = await app.agentAttachments.upload(
      { ...scope, sessionId: current.id },
      { originalName: 'note.txt', mimeType: 'text/plain', data: Buffer.from('text') },
    )
    const video = await storeAsset({ db: app.db, storage: app.storage }, {
      dramaId: WS, type: 'production_video', mimeType: 'video/mp4', buffer: Buffer.from('video'),
    })
    const input = { shotId: 'shot_invalid_ref', sceneId: 'scene_invalid_ref', prompt: '雨中的码头', characterIds: [] }
    const context = { ...ctx, sessionId: current.id }
    await expect(callTool('generate_storyboard_image', {
      ...input, attachmentReferences: [{ attachmentId: foreign.id, purpose: '构图' }],
    }, context)).rejects.toThrow(/attachment not found/)
    await expect(callTool('generate_storyboard_image', {
      ...input, attachmentReferences: [{ attachmentId: text.id, purpose: '构图' }],
    }, context)).rejects.toThrow(/not a valid image/)
    await expect(callTool('generate_storyboard_image', {
      ...input, assetReferences: [{ assetId: video.assetId, purpose: '光线' }],
    }, context)).rejects.toThrow(/reference asset is not an image/)
  })

  test('generate_storyboard_image requires a prior confirmation for a configured production shot', async () => {
    const dramaId = 'production-image-confirmation'
    await registerTestDramas(app, [dramaId])
    const session = createDramaSession({ dramaId, episodes: {} })
    const episodeId = createEpisode(session, { title: '第一集' })
    const heading = session.getEpisodeBlocks(episodeId)[0]
    if (heading?.type !== 'sceneHeading') throw new Error('missing initial scene')
    const roll = session.addProductionRoll(heading.sceneId)!
    const [blankShot] = session.getProductionShotsByRoll(roll.id)
    const shot = { ...blankShot!, imageAssetId: 'asset_current', sketchSource: { kind: 'production' as const } }
    session.upsertProductionShot(shot)

    const snapshot = snapshotRowFromSession(session)
    const saved = await app.inject({
      method: 'PUT', url: `/api/dramas/${dramaId}/snapshot`,
      payload: {
        dramaId, snapshotBytes: bytesToBase64(snapshot.snapshotBytes), version: bytesToBase64(snapshot.version),
        frontier: snapshot.frontier, createdAt: snapshot.createdAt,
      },
    })
    expect(saved.statusCode).toBeLessThan(300)
    const { id: sessionId } = await new AgentSessionsStore(app.db).create(dramaId, LOCAL_USER_ID)
    const attachment = await app.agentAttachments.upload(
      { dramaId, userId: LOCAL_USER_ID, sessionId },
      { originalName: 'reference.png', mimeType: 'image/png', data: TINY_PNG },
    )
    const agentApi = createInjectAgentApi(app, dramaId)
    const bind = createScriptRunner()
    const context = (offeredImageRevisions: ReadonlySet<string>) => ({
      ...ctx,
      agentApi,
      sessionId,
      executeScript: bind({
        dramaId, agentApi, locale: 'zh-CN', agentMessageId: 'regenerate',
        offeredImageRevisions, onHistoryError: (error) => { throw error },
      }),
    })
    const input = {
      shotId: shot.id, sceneId: shot.sceneId, prompt: '雾中码头', characterIds: [],
      attachmentReferences: [{ attachmentId: attachment.id, purpose: '构图' }],
    }
    const initialContext = context(new Set())
    const pending = await callTool('generate_storyboard_image', input, initialContext) as {
      status: string
      replacements: { imageRevision: string }[]
    }
    expect(pending).toMatchObject({
      status: 'confirmation_required',
      replacements: [{ shotId: shot.id, currentAssetId: 'asset_current' }],
    })
    const confirmedImageRevision = pending.replacements[0]!.imageRevision
    const confirmed = { ...input, confirmedImageRevision }
    await expect(callTool('generate_storyboard_image', confirmed, initialContext)).resolves.toEqual(pending)
    const approvedContext = context(new Set([confirmedImageRevision]))
    await expect(callTool('generate_storyboard_image', {
      ...confirmed, attachmentReferences: [{ attachmentId: attachment.id, purpose: '角色造型' }],
    }, approvedContext)).resolves.toMatchObject({
      status: 'confirmation_required',
      replacements: [{ imageRevision: expect.not.stringMatching(confirmedImageRevision) }],
    })
    expect(await app.db.select().from(imageGenJobs).where(eq(imageGenJobs.dramaId, dramaId))).toEqual([])

    const result = await callTool('generate_storyboard_image', confirmed, approvedContext) as {
      jobId: string
    }
    expect(result).toMatchObject({ jobId: expect.any(String), status: 'queued' })
    await advanceImages()
    const [job] = await app.db.select().from(imageGenJobs).where(eq(imageGenJobs.id, result.jobId))
    expect(job).toMatchObject({
      status: 'succeeded',
      requestJson: {
        targetAssetType: 'production_shot',
        mode: 'image_to_image',
        binding: {
          entity: 'productionShot', entityId: shot.id, sceneId: shot.sceneId,
          expectedImageRevision: productionShotImageState(session, shot).revision,
        },
      },
    })
  })

  test('generate_storyboard_image includes a set top view after the multi-view reference', async () => {
    const storage = { db: app.db, storage: app.storage }
    const locImg = await storeAsset(storage, { dramaId: WS, type: 'set_image', buffer: TINY_PNG, mimeType: 'image/png' })
    const multiView = await storeAsset(storage, { dramaId: WS, type: 'set_image', buffer: TINY_PNG, mimeType: 'image/png' })
    const topView = await storeAsset(storage, { dramaId: WS, type: 'set_image', buffer: TINY_PNG, mimeType: 'image/png' })
    await app.db.insert(sets).values({
      id: 'set_sb_top', dramaId: WS, name: '旧货码头',
      imageAssetId: locImg.assetId, multiViewAssetId: multiView.assetId, topViewAssetId: topView.assetId,
      createdAt: 1, updatedAt: 1,
    })

    const out = (await callTool('generate_storyboard_image', {
      shotId: 'shot_sb_top', sceneId: 'scene_sb_top', prompt: '码头全景',
      characterIds: [], setId: 'set_sb_top',
    })) as { jobId: string }
    const job = (await app.db.select().from(imageGenJobs)).find((row) => row.id === out.jobId)
    const request = job?.requestJson as { referenceAssetIds: string[]; composedPrompt: string }
    expect(request.referenceAssetIds).toEqual([locImg.assetId, multiView.assetId, topView.assetId])
    expect(request.composedPrompt).toContain('参考图 3:布景「旧货码头」俯视布局图(平面结构与动线参考)')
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
      await insertSet('set_gen_language')
      const setResult = (await callTool('generate_set_image', {
        setId: 'set_gen_language',
        prompt: 'An empty harbor office',
      })) as { jobId: string }
      const setJob = (await app.db.select().from(imageGenJobs)).find((row) => row.id === setResult.jobId)
      expect((setJob?.requestJson as { contentLanguage?: string }).contentLanguage).toBe('en')

      await insertCharacter('character_gen_language')
      await app.db.update(characters).set({ appearance: 'short hair' }).where(eq(characters.id, 'character_gen_language'))
      const portraitResult = (await callTool('generate_character_image', {
        characterId: 'character_gen_language', slot: 'avatar', prompt: 'A red cloak and a wide-brimmed hat',
      })) as { jobId: string }
      const portraitJob = (await app.db.select().from(imageGenJobs)).find((row) => row.id === portraitResult.jobId)
      expect((portraitJob?.requestJson as { prompt: string }).prompt).toBe('short hair')
      expect((portraitJob?.requestJson as { composedPrompt: string }).composedPrompt).toContain('Composition: a shoulders-up')
      expect((portraitJob?.requestJson as { composedPrompt: string }).composedPrompt).not.toContain('red cloak')

      await saveTestPortrait('character_gen_language')
      const shotResult = await callTool('generate_storyboard_image', {
        shotId: 'shot_gen_language', sceneId: 'scene_gen_language',
        prompt: 'An empty harbor office', characterIds: ['character_gen_language'],
      }) as { jobId: string }
      const [shotJob] = await app.db.select().from(imageGenJobs).where(eq(imageGenJobs.id, shotResult.jobId))
      expect(shotJob?.requestJson).toMatchObject({
        contentLanguage: 'en',
        brief: { references: [expect.stringContaining('Character portrait of')] },
      })

      await insertDefaultLook('character_gen_language', undefined, 'black suit')
      const stylingResult = (await callTool('generate_character_image', {
        characterId: 'character_gen_language', slot: 'styling',
      })) as { jobId: string }
      const stylingJob = (await app.db.select().from(imageGenJobs)).find((row) => row.id === stylingResult.jobId)
      expect((stylingJob?.requestJson as { prompt: string }).prompt).toContain('front, side, and back')
      expect((stylingJob?.requestJson as { prompt: string }).prompt).toContain('Appearance:short hair\nCostume and styling:black suit')
    } finally {
      if (previousLanguage === undefined) delete ctx.contentLanguage
      else ctx.contentLanguage = previousLanguage
    }
  })

  test('generate_storyboard_image truncates references to the provider cap, legend stays aligned', async () => {
    const storage = { db: app.db, storage: app.storage }
    const locImg = await storeAsset(storage, { dramaId: WS, type: 'set_image', buffer: TINY_PNG, mimeType: 'image/png' })
    const multiView = await storeAsset(storage, { dramaId: WS, type: 'set_image', buffer: TINY_PNG, mimeType: 'image/png' })
    const topView = await storeAsset(storage, { dramaId: WS, type: 'set_image', buffer: TINY_PNG, mimeType: 'image/png' })
    const a1 = await storeAsset(storage, { dramaId: WS, type: 'character_avatar', buffer: TINY_PNG, mimeType: 'image/png' })
    const s1 = await storeAsset(storage, { dramaId: WS, type: 'character_styling', buffer: TINY_PNG, mimeType: 'image/png' })
    const a2 = await storeAsset(storage, { dramaId: WS, type: 'character_avatar', buffer: TINY_PNG, mimeType: 'image/png' })
    const s2 = await storeAsset(storage, { dramaId: WS, type: 'character_styling', buffer: TINY_PNG, mimeType: 'image/png' })
    await app.db.insert(sets).values({ id: 'set_sb_2', dramaId: WS, name: '茶馆', imageAssetId: locImg.assetId, multiViewAssetId: multiView.assetId, topViewAssetId: topView.assetId, createdAt: 1, updatedAt: 1 })
    await app.db.insert(characters).values({ id: 'character_sb_2', dramaId: WS, name: '甲', color: 'amber', avatarAssetId: a1.assetId, createdAt: 1, updatedAt: 1 })
    await app.db.insert(characters).values({ id: 'character_sb_3', dramaId: WS, name: '乙', color: 'teal', avatarAssetId: a2.assetId, createdAt: 1, updatedAt: 1 })
    await insertDefaultLook('character_sb_2', s1.assetId)
    await insertDefaultLook('character_sb_3', s2.assetId)

    const out = (await callTool('generate_storyboard_image', {
      shotId: 'shot_sb_2', sceneId: 'scene_sb_2', prompt: '甲乙对坐',
      characterIds: ['character_sb_2', 'character_sb_3'], setId: 'set_sb_2',
    })) as { jobId: string }
    const job = (await app.db.select().from(imageGenJobs)).find((row) => row.id === out.jobId)
    const request = job?.requestJson as { referenceAssetIds: string[]; composedPrompt: string }
    // fake provider 上限 4:布景主图 + 多视角 + 俯视 + 甲形象,其余参考被截断。
    expect(request.referenceAssetIds).toEqual([locImg.assetId, multiView.assetId, topView.assetId, a1.assetId])
    expect(request.composedPrompt).toContain('参考图 4:角色「甲」形象图')
    expect(request.composedPrompt).not.toContain('参考图5')
  })

  test('create_video_job forwards capability-negotiated omni ids', async () => {
    const seen: VideoGenRequest[] = []
    const probe: VideoGenProvider = {
      id: 'probe',
      defaultModel: 'probe-standard',
      models: [{ id: 'probe-standard', label: 'Standard' }, { id: 'probe-short', label: 'Short' }],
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
      capabilitiesFor(model) {
        return model === 'probe-short' ? { ...this.capabilities, durationRange: [4, 8] } : this.capabilities
      },
      async generate(request) {
        seen.push(request)
        return { kind: 'pending', providerTaskId: 'probe_task' }
      },
      async checkTask(taskId) {
        return { kind: 'pending', providerTaskId: taskId }
      },
    }
    app.videoGen.providers.set('probe', probe)
    app.videoGen.defaultProvider = 'probe'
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

    expect(await callTool('list_video_providers', {})).toMatchObject({
      providers: expect.arrayContaining([expect.objectContaining({
        id: 'probe',
        models: expect.arrayContaining([expect.objectContaining({
          id: 'probe-short', capabilities: expect.objectContaining({ durationRange: [4, 8] }),
        })]),
      })]),
    })
    for (const durationSeconds of [3, 7.6, 9]) {
      await expect(callTool('create_video_job', {
        prompt: '夜戏', model: 'probe-short', durationSeconds,
      })).rejects.toThrow('accepts 4–8s in whole seconds')
    }
    expect(seen).toHaveLength(1)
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
