import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { closeDb, createDb } from '../src/db/index.js'
import type { Db } from '../src/db/index.js'
import {
  assets,
  characterLookAssets,
  characterLooks,
  imageGenJobs,
  entityImageVersions,
  characters,
  sets,
  props,
} from '../src/db/schema.js'
import * as lookStore from '../src/entities/looks.js'
import { defaultLookId, readDefaultLook, syncDefaultLook } from '../src/entities/looks.js'
import { createEventBus } from '../src/realtime/event-bus.js'
import { createEntityImageBindingApplier, parseEntityImageBinding } from '../src/imagegen/binding.js'
import { recordEntityImageVersions } from '../src/imagegen/history.js'
import { ImageGenError } from '../src/imagegen/errors.js'
import { ImageGenService } from '../src/imagegen/service.js'
import type { ImageGenProvider } from '../src/imagegen/types.js'
import { storeAsset } from '../src/storage/assets.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import type { ObjectStorage } from '../src/storage/types.js'

const WS = 'dreamloom'
const migrationsFolder = new URL('../drizzle', import.meta.url).pathname
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

function fakeProvider(): ImageGenProvider {
  return {
    id: 'fake',
    capabilities: {
      modes: ['text_to_image', 'edit'],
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

let db: Db
let storage: ObjectStorage
let service: ImageGenService
let bus: ReturnType<typeof createEventBus>
let tmp: string

function autoRunService(svc: ImageGenService): ImageGenService {
  const createJob = svc.createJob.bind(svc)
  svc.createJob = async (dramaId, body) => {
    const created = await createJob(dramaId, body)
    await svc.advanceRunningJobs()
    return (await svc.getJob(dramaId, created.id))!
  }
  return svc
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'imagegen-binding-'))
  db = createDb(join(tmp, 'app.db'), migrationsFolder)
  storage = createLocalObjectStorage(join(tmp, 'assets'))
  bus = createEventBus()
  service = autoRunService(
    new ImageGenService({
      db,
      storage,
      config: { providers: new Map([['fake', fakeProvider()]]), defaultProvider: 'fake' },
      events: bus,
    }),
  )
})
afterAll(() => {
  closeDb(db)
  rmSync(tmp, { recursive: true, force: true })
})

const insertCharacter = (id: string, avatarAssetId?: string) =>
  db.insert(characters).values({
    id,
    dramaId: WS,
    name: '阿黎',
    color: 'slate',
    ...(avatarAssetId ? { avatarAssetId } : {}),
    createdAt: 1,
    updatedAt: 1,
  })

const insertSet = (id: string, imageAssetId?: string, multiViewAssetId?: string, topViewAssetId?: string) =>
  db.insert(sets).values({
    id,
    dramaId: WS,
    name: '集装箱迷宫',
    ...(imageAssetId ? { imageAssetId } : {}),
    ...(multiViewAssetId ? { multiViewAssetId } : {}),
    ...(topViewAssetId ? { topViewAssetId } : {}),
    createdAt: 1,
    updatedAt: 1,
  })

const insertProp = (id: string, imageAssetId?: string) =>
  db.insert(props).values({
    id,
    dramaId: WS,
    name: '旧怀表',
    ...(imageAssetId ? { imageAssetId } : {}),
    createdAt: 1,
    updatedAt: 1,
  })

async function versionsOf(entityId: string) {
  return db.select({ slot: entityImageVersions.slot, assetId: entityImageVersions.assetId })
    .from(entityImageVersions).where(eq(entityImageVersions.entityId, entityId))
}

describe('parseEntityImageBinding', () => {
  test('undefined input means no binding', () => {
    expect(parseEntityImageBinding(undefined)).toBeUndefined()
  })

  test('accepts the character and set shapes', () => {
    expect(parseEntityImageBinding({ entity: 'character', entityId: 'c1', field: 'avatarAssetId' })).toEqual({
      entity: 'character',
      entityId: 'c1',
      field: 'avatarAssetId',
    })
    expect(parseEntityImageBinding({ entity: 'set', entityId: 'l1', field: 'imageAssetId' })).toEqual({
      entity: 'set',
      entityId: 'l1',
      field: 'imageAssetId',
    })
    expect(parseEntityImageBinding({ entity: 'set', entityId: 'l1', field: 'topViewAssetId' })).toEqual({
      entity: 'set',
      entityId: 'l1',
      field: 'topViewAssetId',
    })
    expect(parseEntityImageBinding({ entity: 'set', entityId: 'l1', field: 'multiViewAssetId' })).toEqual({
      entity: 'set',
      entityId: 'l1',
      field: 'multiViewAssetId',
    })
  })

  test('accepts default-look image bindings', () => {
    expect(parseEntityImageBinding({
      entity: 'character', entityId: 'character_1', field: 'lookAsset', lookAssetRole: 'reference',
    })).toEqual({ entity: 'character', entityId: 'character_1', field: 'lookAsset', lookAssetRole: 'reference' })
    expect(() => parseEntityImageBinding({
      entity: 'character', entityId: 'character_1', field: 'lookAsset', lookAssetRole: 'frontal',
    })).toThrow(ImageGenError)
  })

  test('accepts the prop shape (imageAssetId only)', () => {
    expect(parseEntityImageBinding({ entity: 'prop', entityId: 'prop_1', field: 'imageAssetId' })).toEqual({
      entity: 'prop',
      entityId: 'prop_1',
      field: 'imageAssetId',
    })
    expect(() => parseEntityImageBinding({ entity: 'prop', entityId: 'prop_1', field: 'multiViewAssetId' })).toThrow(
      ImageGenError,
    )
  })

  test('accepts the shot shape (entityId=shotId + sceneId)', () => {
    expect(parseEntityImageBinding({ entity: 'shot', entityId: 'shot_1', sceneId: 'scene_1' })).toEqual({
      entity: 'shot',
      entityId: 'shot_1',
      sceneId: 'scene_1',
    })
    expect(() => parseEntityImageBinding({ entity: 'shot', entityId: 'shot_1' })).toThrow(ImageGenError)
    expect(() => parseEntityImageBinding({ entity: 'shot', entityId: 'shot_1', sceneId: '' })).toThrow(ImageGenError)
  })

  test('accepts the productionShot shape (entityId=productionShotId + sceneId)', () => {
    expect(
      parseEntityImageBinding({ entity: 'productionShot', entityId: 'pshot_1', sceneId: 'scene_1' }),
    ).toEqual({ entity: 'productionShot', entityId: 'pshot_1', sceneId: 'scene_1' })
    expect(() => parseEntityImageBinding({ entity: 'productionShot', entityId: 'pshot_1' })).toThrow(
      ImageGenError,
    )
  })

  test('accepts productionImage with roll, scene and expected operation token', () => {
    expect(
      parseEntityImageBinding({
        entity: 'productionImage',
        entityId: 'pimage_1',
        rollId: 'proll_1',
        sceneId: 'scene_1',
        expectedOperationId: 'op_1',
      }),
    ).toEqual({
      entity: 'productionImage',
      entityId: 'pimage_1',
      rollId: 'proll_1',
      sceneId: 'scene_1',
      expectedOperationId: 'op_1',
    })
  })

  test.each([
    { rollId: '', sceneId: 'scene_1', expectedOperationId: 'op_1' },
    { rollId: 'proll_1', sceneId: '', expectedOperationId: 'op_1' },
    { rollId: 'proll_1', sceneId: 'scene_1', expectedOperationId: '' },
    { rollId: 'proll_1', sceneId: 'scene_1', expectedOperationId: 20 },
    { rollId: 'proll_1', sceneId: 'scene_1' },
  ])('rejects invalid productionImage binding %#', (invalid) => {
    expect(() =>
      parseEntityImageBinding({ entity: 'productionImage', entityId: 'pimage_1', ...invalid }),
    ).toThrow(ImageGenError)
  })

  test('rejects mismatched entity/field pairs and bad entityIds', () => {
    expect(() => parseEntityImageBinding({ entity: 'character', entityId: 'c1', field: 'imageAssetId' })).toThrow(ImageGenError)
    expect(() => parseEntityImageBinding({ entity: 'set', entityId: 'l1', field: 'avatarAssetId' })).toThrow(ImageGenError)
    expect(() => parseEntityImageBinding({ entity: 'character', entityId: '', field: 'avatarAssetId' })).toThrow(ImageGenError)
    expect(() => parseEntityImageBinding('avatarAssetId')).toThrow(ImageGenError)
  })

  test('createJob rejects an invalid binding with INVALID_REQUEST', async () => {
    await expect(
      service.createJob(WS, { prompt: 'x', targetAssetType: 'character_avatar', binding: { entity: 'character' } }),
    ).rejects.toThrow(/binding/)
  })
})

describe('ImageGenService prompt composition', () => {
  test('character avatar generation adds a shoulder-up facial composition without changing styling prompts', async () => {
    const prompts: string[] = []
    const provider = fakeProvider()
    const delegate = fakeProvider()
    provider.generate = async (request) => {
      prompts.push(request.prompt)
      return delegate.generate(request)
    }
    const capturingService = autoRunService(
      new ImageGenService({
        db,
        storage,
        config: { providers: new Map([['fake', provider]]), defaultProvider: 'fake' },
      }),
    )

    await capturingService.createJob(WS, { prompt: '林萧,短黑发', targetAssetType: 'character_avatar' })
    await capturingService.createJob(WS, {
      prompt: '林萧戴宽檐帽与披风的定妆照,正面/侧面/背面三视图',
      targetAssetType: 'character_styling',
    })

    expect(prompts[0]).toContain('林萧,短黑发\n构图:人类角色采用头肩特写')
    expect(prompts[0]).toContain('纯色背景')
    expect(prompts[0]).toContain('明确为成年人时，肩颈自然露出')
    expect(prompts[0]).toContain('非人类角色按其形态和设定选择构图、背景与装束')
    expect(prompts[1]).toBe('林萧戴宽檐帽与披风的定妆照,正面/侧面/背面三视图')
  })

  test('character avatar jobs use the saved appearance instead of a caller prompt or styling note', async () => {
    await insertCharacter('character_avatar_prompt')
    await db.update(characters)
      .set({ appearance: '灰蓝杏眼,铜栗色卷发' })
      .where(eq(characters.id, 'character_avatar_prompt'))
    await db.insert(characterLooks).values({
      id: defaultLookId('character_avatar_prompt'),
      dramaId: WS,
      characterId: 'character_avatar_prompt',
      name: '默认造型',
      stylingNote: '宽檐紫边帽,白底紫细条纹长外套',
      isDefault: true,
      createdAt: 1,
      updatedAt: 1,
    })

    const prompts: string[] = []
    const provider = fakeProvider()
    const delegate = fakeProvider()
    provider.generate = async (request) => {
      prompts.push(request.prompt)
      return delegate.generate(request)
    }
    const capturingService = autoRunService(
      new ImageGenService({
        db,
        storage,
        config: { providers: new Map([['fake', provider]]), defaultProvider: 'fake' },
      }),
    )

    const job = await capturingService.createJob(WS, {
      prompt: '戴帽子的露丝,红色斗篷',
      targetAssetType: 'character_avatar',
      binding: { entity: 'character', entityId: 'character_avatar_prompt', field: 'avatarAssetId' },
    })

    expect((job.request as { prompt: string }).prompt).toBe('灰蓝杏眼,铜栗色卷发')
    expect(prompts[0]).toContain('灰蓝杏眼,铜栗色卷发')
    expect(prompts[0]).not.toContain('宽檐紫边帽')
    expect(prompts[0]).not.toContain('红色斗篷')
  })

  test('a saved non-human avatar presentation takes precedence over the fallback composition', async () => {
    const characterId = 'character_avatar_nonhuman'
    const appearance = '白色机械蜘蛛，八条腿上有蓝色关节。\n[呈现] 全身构图，背景为蛛巢。'
    await insertCharacter(characterId)
    await db.update(characters).set({ appearance }).where(eq(characters.id, characterId))

    const job = await service.createJob(WS, {
      prompt: '正面人像',
      targetAssetType: 'character_avatar',
      binding: { entity: 'character', entityId: characterId, field: 'avatarAssetId' },
    })

    expect(job.request).toMatchObject({ prompt: appearance })
    expect(job.request).not.toHaveProperty('composedPrompt')
  })
})

describe('ImageGenService binding application', () => {
  test('inpainting a scout image updates that slot and keeps its derived views', async () => {
    const source = await storeAsset({ db, storage }, { dramaId: WS, type: 'set_image', buffer: TINY_PNG, mimeType: 'image/png' })
    await insertSet('set_inpaint', source.assetId, 'existing_multi', 'existing_top')

    const job = await service.createJob(WS, {
      prompt: '调整门的颜色', mode: 'edit', targetAssetType: 'set_image', referenceAssetIds: [source.assetId],
      binding: { entity: 'set', entityId: 'set_inpaint', field: 'imageAssetId', expectedAssetId: source.assetId },
    })

    expect(job.status).toBe('succeeded')
    expect((await db.select().from(sets).where(eq(sets.id, 'set_inpaint')))[0]).toMatchObject({
      imageAssetId: job.assetIds?.[0], topViewAssetId: 'existing_top', multiViewAssetId: 'existing_multi',
    })
  })

  test('a late inpaint result cannot overwrite a newer prop image', async () => {
    const source = await storeAsset({ db, storage }, { dramaId: WS, type: 'prop_image', buffer: TINY_PNG, mimeType: 'image/png' })
    await insertProp('prop_inpaint', source.assetId)
    const queuedService = new ImageGenService({
      db, storage, config: { providers: new Map([['fake', fakeProvider()]]), defaultProvider: 'fake' }, events: bus,
    })
    const job = await queuedService.createJob(WS, {
      prompt: '调整表盘颜色', mode: 'edit', targetAssetType: 'prop_image', referenceAssetIds: [source.assetId],
      binding: { entity: 'prop', entityId: 'prop_inpaint', field: 'imageAssetId', expectedAssetId: source.assetId },
    })
    await db.update(props).set({ imageAssetId: 'newer_prop_image' }).where(eq(props.id, 'prop_inpaint'))
    await queuedService.advanceRunningJobs()

    expect((await queuedService.getJob(WS, job.id))?.status).toBe('succeeded')
    expect((await db.select().from(props).where(eq(props.id, 'prop_inpaint')))[0]?.imageAssetId).toBe('newer_prop_image')
    expect(await versionsOf('prop_inpaint')).toEqual([])
  })

  test('inpainting a portrait keeps the local edit prompt', async () => {
    const source = await storeAsset({ db, storage }, { dramaId: WS, type: 'character_avatar', buffer: TINY_PNG, mimeType: 'image/png' })
    await insertCharacter('character_inpaint', source.assetId)

    const job = await service.createJob(WS, {
      prompt: '调整眼镜的颜色', mode: 'edit', targetAssetType: 'character_avatar', referenceAssetIds: [source.assetId],
      binding: { entity: 'character', entityId: 'character_inpaint', field: 'avatarAssetId', expectedAssetId: source.assetId },
    })

    expect(job.status).toBe('succeeded')
    expect(job.request).toMatchObject({ prompt: '调整眼镜的颜色' })
    expect(job.request).not.toHaveProperty('composedPrompt')
    expect((await db.select().from(characters).where(eq(characters.id, 'character_inpaint')))[0]?.avatarAssetId).toBe(job.assetIds?.[0])
    expect(new Set(await versionsOf('character_inpaint'))).toEqual(new Set([
      { slot: 'character_avatar', assetId: source.assetId },
      { slot: 'character_avatar', assetId: job.assetIds?.[0] },
    ]))
  })

  test('inpainting a costume reference leaves the other look assets and description intact', async () => {
    const source = await storeAsset({ db, storage }, { dramaId: WS, type: 'character_styling', buffer: TINY_PNG, mimeType: 'image/png' })
    const entityId = 'character_look_inpaint'
    await insertCharacter(entityId, 'existing_portrait')
    await syncDefaultLook(db, {
      dramaId: WS, characterId: entityId, stylingNote: '旧外套',
      referenceAssetId: source.assetId, threeViewAssetId: 'existing_three_view', createdAt: 1,
    })

    const job = await service.createJob(WS, {
      prompt: '改纽扣颜色', mode: 'edit', targetAssetType: 'character_styling', referenceAssetIds: [source.assetId],
      binding: { entity: 'character', entityId, field: 'lookAsset', lookAssetRole: 'reference', expectedAssetId: source.assetId },
    })

    expect(job.status).toBe('succeeded')
    expect(await readDefaultLook(db, WS, entityId)).toMatchObject({
      stylingNote: '旧外套', assets: [
        { role: 'reference', assetId: job.assetIds?.[0] },
        { role: 'three_view', assetId: 'existing_three_view' },
      ],
    })
  })

  test('concurrent front generation and three-view replacement each apply their own image', async () => {
    const entityId = 'character_parallel_roles'
    await insertCharacter(entityId)
    await syncDefaultLook(db, {
      dramaId: WS, characterId: entityId, stylingNote: '沿用造型', referenceAssetId: 'old-front',
      threeViewAssetId: 'old-three', createdAt: 1,
    })
    await storeAsset({ db, storage }, {
      assetId: 'restored-three', dramaId: WS, type: 'character_styling', buffer: TINY_PNG, mimeType: 'image/png',
    })
    await recordEntityImageVersions(db, WS, 'editor', entityId, [{ slot: 'character_three_view', assetId: 'restored-three' }])
    const apply = createEntityImageBindingApplier({ db, events: bus })
    const binding = { entity: 'character', entityId, field: 'lookAsset' } as const
    await Promise.all([
      apply(WS, { ...binding, lookAssetRole: 'reference' }, 'new-front'),
      apply(WS, { ...binding, lookAssetRole: 'three_view' }, 'restored-three', 'history'),
    ])
    const look = await readDefaultLook(db, WS, entityId)
    expect(look?.assets.map(({ assetId }) => assetId)).toEqual(['new-front', 'restored-three'])
    expect(look?.stylingNote).toBe('沿用造型')
  })

  test('a front image update preserves a note and three-view changed after it read the look', async () => {
    const entityId = 'character_look_snapshot'
    await insertCharacter(entityId)
    await syncDefaultLook(db, {
      dramaId: WS, characterId: entityId, stylingNote: 'old-note', referenceAssetId: 'old-front',
      threeViewAssetId: 'old-three', createdAt: 1,
    })
    const read = lookStore.readDefaultLook
    const spy = vi.spyOn(lookStore, 'readDefaultLook').mockImplementationOnce(async (...args) => {
      const snapshot = await read(...args)
      // The other writer has committed after the front job took its snapshot.
      await db.update(characterLooks).set({ stylingNote: 'edited-note' }).where(eq(characterLooks.id, snapshot!.id))
      await db.update(characterLookAssets).set({ assetId: 'restored-three' })
        .where(eq(characterLookAssets.assetId, 'old-three'))
      return snapshot
    })
    try {
      const apply = createEntityImageBindingApplier({ db, events: bus })
      await apply(WS, { entity: 'character', entityId, field: 'lookAsset', lookAssetRole: 'reference' }, 'new-front')
      const look = await read(db, WS, entityId)
      expect(look?.assets.map(({ assetId }) => assetId)).toEqual(['new-front', 'restored-three'])
      expect(look?.stylingNote).toBe('edited-note')
    } finally {
      spy.mockRestore()
    }
  })

  test('a three-view job checks its front reference inside its final write', async () => {
    const entityId = 'character_three_view_source_race'
    const material = { dramaId: WS, type: 'character_styling' as const, buffer: TINY_PNG, mimeType: 'image/png' }
    const front = await storeAsset({ db, storage }, material)
    const replacement = await storeAsset({ db, storage }, material)
    await insertCharacter(entityId)
    await syncDefaultLook(db, {
      dramaId: WS, characterId: entityId, stylingNote: null, referenceAssetId: front.assetId,
      threeViewAssetId: null, createdAt: 1,
    })
    const provider = fakeProvider()
    provider.capabilities.modes = ['image_to_image']
    const svc = new ImageGenService({
      db, storage, config: { providers: new Map([['fake', provider]]), defaultProvider: 'fake' }, events: bus,
    })
    const job = await svc.createJob(WS, {
      prompt: 'Views', mode: 'image_to_image', targetAssetType: 'character_styling', referenceAssetIds: [front.assetId],
      binding: { entity: 'character', entityId, field: 'lookAsset', lookAssetRole: 'three_view' },
    })
    const read = lookStore.readDefaultLook
    let swapped = false
    const spy = vi.spyOn(lookStore, 'readDefaultLook').mockImplementation(async (...args) => {
      const snapshot = await read(...args)
      const [state] = await db.select({ status: imageGenJobs.status }).from(imageGenJobs).where(eq(imageGenJobs.id, job.id))
      if (state?.status === 'finalizing' && !swapped) {
        swapped = true
        await db.update(characterLookAssets).set({ assetId: replacement.assetId }).where(eq(characterLookAssets.assetId, front.assetId))
      }
      return snapshot
    })
    try {
      await svc.advanceRunningJobs()
      expect(swapped).toBe(true)
      expect(await svc.getJob(WS, job.id)).toMatchObject({ status: 'failed', error: { code: 'REFERENCE_CHANGED' } })
      expect((await read(db, WS, entityId))?.assets.map(a => a.assetId)).toEqual([replacement.assetId])
    } finally {
      spy.mockRestore()
    }
  })

  test('replacing an avatar retains the previously uploaded asset', async () => {
    const { assetId: oldAssetId } = await storeAsset(
      { db, storage },
      { dramaId: WS, type: 'character_avatar', buffer: TINY_PNG, mimeType: 'image/png' },
    )
    await insertCharacter('character_bind_1', oldAssetId)

    const job = await service.createJob(WS, {
      prompt: '新形象',
      targetAssetType: 'character_avatar',
      binding: { entity: 'character', entityId: 'character_bind_1', field: 'avatarAssetId' },
    })
    expect(job.status).toBe('succeeded')

    const row = (await db.select().from(characters).where(eq(characters.id, 'character_bind_1')))[0]
    expect(row?.avatarAssetId).toBe(job.assetIds?.[0])
    expect(row?.avatarAssetId).not.toBe(oldAssetId)
    const oldRow = (await db.select().from(assets).where(eq(assets.id, oldAssetId)))[0]
    expect(oldRow).toBeDefined()
  })

  test('a lookAsset binding fills the default look without touching character columns', async () => {
    const old = await storeAsset(
      { db, storage },
      { dramaId: WS, type: 'character_styling', buffer: TINY_PNG, mimeType: 'image/png' },
    )
    await db.insert(characters).values({
      id: 'character_bind_styling',
      dramaId: WS,
      name: '阿黎',
      color: 'slate',
      createdAt: 1,
      updatedAt: 1,
    })
    await db.insert(characterLooks).values({
      id: defaultLookId('character_bind_styling'),
      dramaId: WS,
      characterId: 'character_bind_styling',
      name: '默认造型',
      stylingNote: '旧造型',
      isDefault: true,
      createdAt: 1,
      updatedAt: 1,
    })
    await db.insert(characterLookAssets).values({
      id: 'lookasset_ref_character_bind_styling',
      dramaId: WS,
      lookId: defaultLookId('character_bind_styling'),
      assetId: old.assetId,
      role: 'reference',
      sortOrder: 0,
      createdAt: 1,
    })

    const job = await service.createJob(WS, {
      prompt: '新定妆照',
      targetAssetType: 'character_styling',
      binding: { entity: 'character', entityId: 'character_bind_styling', field: 'lookAsset', lookAssetRole: 'reference' },
    })
    const assetId = job.assetIds?.[0]
    expect(assetId).toBeDefined()

    const look = await readDefaultLook(db, WS, 'character_bind_styling')
    expect(look?.stylingNote).toBe('旧造型')
    expect(look?.assets.find((asset) => asset.role === 'reference')?.assetId).toBe(assetId)
    expect((await db.select().from(assets).where(eq(assets.id, old.assetId)))[0]).toBeDefined()
  })

  test('legacy styling bindings normalize only at the job parser boundary', async () => {
    const { parseEntityImageBinding } = await import('../src/imagegen/binding.js')
    expect(parseEntityImageBinding({
      entity: 'character', entityId: 'character_bind_styling', field: 'stylingAssetId',
    })).toEqual({
      entity: 'character', entityId: 'character_bind_styling', field: 'lookAsset', lookAssetRole: 'reference',
    })
    expect(parseEntityImageBinding({
      entity: 'character', entityId: 'character_bind_styling', field: 'stylingThreeViewAssetId',
    })).toEqual({
      entity: 'character', entityId: 'character_bind_styling', field: 'lookAsset', lookAssetRole: 'three_view',
    })
  })

  test('replacing a set multi-view keeps its main image and previous version', async () => {
    const main = await storeAsset(
      { db, storage },
      { dramaId: WS, type: 'set_image', buffer: TINY_PNG, mimeType: 'image/png' },
    )
    const old = await storeAsset(
      { db, storage },
      { dramaId: WS, type: 'set_image', buffer: TINY_PNG, mimeType: 'image/png' },
    )
    await insertSet('set_bind_multi', main.assetId, old.assetId)
    const job = await service.createJob(WS, {
      prompt: '同一场景多视角',
      targetAssetType: 'set_image',
      binding: { entity: 'set', entityId: 'set_bind_multi', field: 'multiViewAssetId' },
    })
    const row = (await db.select().from(sets).where(eq(sets.id, 'set_bind_multi')))[0]
    expect(row?.imageAssetId).toBe(main.assetId)
    expect(row?.multiViewAssetId).toBe(job.assetIds?.[0])
    expect((await db.select().from(assets).where(eq(assets.id, old.assetId)))[0]).toBeDefined()
    expect((await db.select().from(assets).where(eq(assets.id, main.assetId)))[0]).toBeDefined()
  })

  test('replacing a set main image archives each cleared derived image in its own slot', async () => {
    const [main, top, multi] = await Promise.all(
      ['main', 'top', 'multi'].map(() =>
        storeAsset(
          { db, storage },
          { dramaId: WS, type: 'set_image', buffer: TINY_PNG, mimeType: 'image/png' },
        ),
      ),
    )
    await insertSet('set_bind_main_cascade', main!.assetId, multi!.assetId, top!.assetId)

    const job = await service.createJob(WS, {
      prompt: '新堪景主图',
      targetAssetType: 'set_image',
      binding: { entity: 'set', entityId: 'set_bind_main_cascade', field: 'imageAssetId' },
    })

    const row = (await db.select().from(sets).where(eq(sets.id, 'set_bind_main_cascade')))[0]
    expect(row?.imageAssetId).toBe(job.assetIds?.[0])
    expect(row?.topViewAssetId).toBeNull()
    expect(row?.multiViewAssetId).toBeNull()
    expect(new Set(await versionsOf('set_bind_main_cascade'))).toEqual(new Set([
      { slot: 'set_scout', assetId: main!.assetId },
      { slot: 'set_scout', assetId: job.assetIds?.[0] },
      { slot: 'set_top_view', assetId: top!.assetId },
      { slot: 'set_multi_view', assetId: multi!.assetId },
    ]))
    for (const old of [main!, top!, multi!]) {
      expect((await db.select().from(assets).where(eq(assets.id, old.assetId)))[0]).toBeDefined()
    }
  })

  test('replacing a set top view clears multi-view but keeps the main image', async () => {
    const [main, top, multi] = await Promise.all(
      ['main', 'top', 'multi'].map(() =>
        storeAsset(
          { db, storage },
          { dramaId: WS, type: 'set_image', buffer: TINY_PNG, mimeType: 'image/png' },
        ),
      ),
    )
    await insertSet('set_bind_top_cascade', main!.assetId, multi!.assetId, top!.assetId)

    const job = await service.createJob(WS, {
      prompt: '新俯视布局图',
      targetAssetType: 'set_image',
      binding: { entity: 'set', entityId: 'set_bind_top_cascade', field: 'topViewAssetId' },
    })

    const row = (await db.select().from(sets).where(eq(sets.id, 'set_bind_top_cascade')))[0]
    expect(row?.imageAssetId).toBe(main!.assetId)
    expect(row?.topViewAssetId).toBe(job.assetIds?.[0])
    expect(row?.multiViewAssetId).toBeNull()
    expect((await db.select().from(assets).where(eq(assets.id, main!.assetId)))[0]).toBeDefined()
    expect((await db.select().from(assets).where(eq(assets.id, top!.assetId)))[0]).toBeDefined()
    expect((await db.select().from(assets).where(eq(assets.id, multi!.assetId)))[0]).toBeDefined()
  })

  test('applying the current top view leaves the set revision and its multi-view intact', async () => {
    const { assetId } = await storeAsset({ db, storage }, {
      dramaId: WS, type: 'set_image', buffer: TINY_PNG, mimeType: 'image/png',
    })
    const entityId = 'set_repeat_top'
    await insertSet(entityId, 'scout', 'multi', assetId)
    const apply = createEntityImageBindingApplier({ db, events: bus })
    const applied = await apply(WS, { entity: 'set', entityId, field: 'topViewAssetId' }, assetId, 'replacement')
    expect(applied).toBe(true)
    const [set] = await db.select().from(sets).where(eq(sets.id, entityId))
    expect(set).toMatchObject({ imageAssetId: 'scout', topViewAssetId: assetId, multiViewAssetId: 'multi', updatedAt: 1 })
  })

  test('a prop binding fills imageAssetId, retains the replaced asset and publishes ["props"]', async () => {
    const { assetId: oldAssetId } = await storeAsset(
      { db, storage },
      { dramaId: WS, type: 'prop_image', buffer: TINY_PNG, mimeType: 'image/png' },
    )
    await insertProp('prop_bind_1', oldAssetId)
    const kinds: string[][] = []
    const unsubscribe = bus.subscribe(WS, (event) => kinds.push(event.kinds))
    try {
      const job = await service.createJob(WS, {
        prompt: '旧怀表的特写',
        targetAssetType: 'prop_image',
        binding: { entity: 'prop', entityId: 'prop_bind_1', field: 'imageAssetId' },
      })
      expect(job.status).toBe('succeeded')
      const row = (await db.select().from(props).where(eq(props.id, 'prop_bind_1')))[0]
      expect(row?.imageAssetId).toBe(job.assetIds?.[0])
      expect(row?.imageAssetId).not.toBe(oldAssetId)
      expect((await db.select().from(assets).where(eq(assets.id, oldAssetId)))[0]).toBeDefined()
      expect(kinds).toContainEqual(['props'])
    } finally {
      unsubscribe()
    }
  })

  test('a multi-image result applies the first image and retains every candidate', async () => {
    await insertProp('prop_series')
    const provider = fakeProvider()
    provider.generate = async () => ({
      kind: 'completed', images: Array.from({ length: 3 }, () => ({ data: TINY_PNG, mimeType: 'image/png' })),
    })
    const series = autoRunService(new ImageGenService({
      db, storage, config: { providers: new Map([['fake', provider]]), defaultProvider: 'fake' }, events: bus,
    }))
    const job = await series.createJob(WS, {
      prompt: 'Three variations', targetAssetType: 'prop_image',
      binding: { entity: 'prop', entityId: 'prop_series', field: 'imageAssetId' },
    })
    expect(job.assetIds).toHaveLength(3)
    expect((await db.select().from(props).where(eq(props.id, 'prop_series')))[0]?.imageAssetId).toBe(job.assetIds![0])
    expect(new Set(await versionsOf('prop_series'))).toEqual(new Set(job.assetIds!.map(assetId => ({ slot: 'prop', assetId }))))
  })

  test('a prop binding never touches a prop that belongs to another drama', async () => {
    await db.insert(props).values({
      id: 'prop_bind_xws',
      dramaId: 'drama_other',
      name: '别人的怀表',
      imageAssetId: null,
      createdAt: 1,
      updatedAt: 1,
    })
    const job = await service.createJob(WS, {
      prompt: '越权的道具图',
      targetAssetType: 'prop_image',
      binding: { entity: 'prop', entityId: 'prop_bind_xws', field: 'imageAssetId' },
    })
    expect(job.status).toBe('succeeded')
    const row = (await db.select().from(props).where(eq(props.id, 'prop_bind_xws')))[0]
    expect(row?.dramaId).toBe('drama_other')
    expect(row?.imageAssetId).toBeNull()
  })

  test('a prop binding whose prop was deleted mid-job is a safe no-op (no row recreated)', async () => {
    const kinds: string[][] = []
    const unsubscribe = bus.subscribe(WS, (event) => kinds.push(event.kinds))
    try {
      const job = await service.createJob(WS, {
        prompt: '无主的道具图',
        targetAssetType: 'prop_image',
        binding: { entity: 'prop', entityId: 'prop_gone', field: 'imageAssetId' },
      })
      // Job still succeeds and keeps its asset; the missing prop is not recreated.
      expect(job.status).toBe('succeeded')
      expect(job.assetIds).toHaveLength(1)
      expect((await db.select().from(props).where(eq(props.id, 'prop_gone')))[0]).toBeUndefined()
      expect(kinds.flat()).not.toContain('props')
    } finally {
      unsubscribe()
    }
  })

  test('a binding whose entity was deleted mid-job is a safe no-op', async () => {
    const job = await service.createJob(WS, {
      prompt: '无主的图',
      targetAssetType: 'character_avatar',
      binding: { entity: 'character', entityId: 'character_gone', field: 'avatarAssetId' },
    })
    // Job still succeeds and keeps its asset; only the fill is skipped.
    expect(job.status).toBe('succeeded')
    expect(job.assetIds).toHaveLength(1)
  })

  test('jobs without a binding never touch entity rows', async () => {
    await insertCharacter('character_bind_2')
    const job = await service.createJob(WS, { prompt: '分镜图', targetAssetType: 'storyboard_shot' })
    expect(job.status).toBe('succeeded')
    const row = (await db.select().from(characters).where(eq(characters.id, 'character_bind_2')))[0]
    expect(row?.avatarAssetId).toBeNull()
  })

  test('a shot binding only broadcasts an assets change (the shot lives in the client CRDT)', async () => {
    const kinds: string[][] = []
    const unsubscribe = bus.subscribe(WS, (event) => kinds.push(event.kinds))
    try {
      const job = await service.createJob(WS, {
        prompt: '提灯穿过集装箱迷宫',
        targetAssetType: 'storyboard_shot',
        binding: { entity: 'shot', entityId: 'shot_bind_1', sceneId: 'scene_bind_1' },
      })
      expect(job.status).toBe('succeeded')
      expect(job.assetIds).toHaveLength(1)
      // shot 数据在客户端 CRDT,服务端写不了 → 只广播 assets,由客户端回填。
      expect(kinds).toContainEqual(['assets'])
      expect(kinds.flat()).not.toContain('characters')
      expect(kinds.flat()).not.toContain('sets')
    } finally {
      unsubscribe()
    }
  })

  test('a productionShot binding only broadcasts an assets change (client CRDT)', async () => {
    const kinds: string[][] = []
    const unsubscribe = bus.subscribe(WS, (event) => kinds.push(event.kinds))
    try {
      const job = await service.createJob(WS, {
        prompt: '便利店门口对峙',
        targetAssetType: 'production_shot',
        binding: { entity: 'productionShot', entityId: 'pshot_bind_1', sceneId: 'scene_bind_1' },
      })
      expect(job.status).toBe('succeeded')
      expect(job.assetIds).toHaveLength(1)
      expect(kinds).toContainEqual(['assets'])
      expect(kinds.flat()).not.toContain('characters')
      expect(kinds.flat()).not.toContain('sets')
    } finally {
      unsubscribe()
    }
  })

  test('a productionImage binding stores the asset and only broadcasts assets for client CRDT', async () => {
    const kinds: string[][] = []
    const unsubscribe = bus.subscribe(WS, (event) => kinds.push(event.kinds))
    try {
      const job = await service.createJob(WS, {
        prompt: '雨夜霓虹参考',
        targetAssetType: 'production_image',
        binding: {
          entity: 'productionImage',
          entityId: 'pimage_bind_1',
          rollId: 'proll_bind_1',
          sceneId: 'scene_bind_1',
          expectedOperationId: 'op_bind_1',
        },
      })
      expect(job.status).toBe('succeeded')
      expect(job.assetIds).toHaveLength(1)
      const asset = (await db.select().from(assets).where(eq(assets.id, job.assetIds![0]!)))[0]
      expect(asset?.type).toBe('production_image')
      expect(kinds).toContainEqual(['assets'])
      expect(kinds.flat()).not.toContain('characters')
      expect(kinds.flat()).not.toContain('sets')
      expect(kinds.flat()).not.toContain('props')
    } finally {
      unsubscribe()
    }
  })
})
