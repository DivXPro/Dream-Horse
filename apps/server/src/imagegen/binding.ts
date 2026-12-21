import { setImageSourceChanges, type ReplaceEntityImageCommand } from '@dreamloom/script-core'
import { and, asc, eq, exists, inArray, ne, notExists, or } from 'drizzle-orm'
import { writeDbBatch, type Db } from '../db/index.js'
import { assets, characterLookAssets, characterLooks, characters, sets, props } from '../db/schema.js'
import { LOCAL_USER_ID } from '../identity.js'
import type { EventBus } from '../realtime/event-bus.js'
import { DEFAULT_LOOK_NAME, defaultLookId, readDefaultLook } from '../entities/looks.js'
import { withEntityImageWrite } from '../entities/image-write.js'
import { ImageGenError } from './errors.js'
import { entityImageVersionQuery, recordEntityImageVersions } from './history.js'

/**
 * 实体图片回填绑定:声明「这个生图 job 的产物属于哪个实体的哪个图片字段」。
 * 随 job 请求持久化,finalizeJob 时由服务端自动回填——回填责任不再落在
 * 发起方的前端内存里(web 视图、Agent 工具、未来 worker 均由此收口)。
 *
 * shot 变体是特例:分镜数据在客户端 CRDT 里,服务端写不了,只广播
 * entities.changed(['assets']) 唤醒客户端,由客户端回填 shot.assetId。
 * productionShot 同理(制片分镜也在客户端 CRDT,回填 imageAssetId)。
 */
type ResourceImageBinding = (
  | { entity: 'character'; entityId: string; field: 'avatarAssetId' }
  | { entity: 'character'; entityId: string; field: 'lookAsset'; lookAssetRole: 'reference' | 'three_view' }
  | { entity: 'set'; entityId: string; field: 'imageAssetId' | 'topViewAssetId' | 'multiViewAssetId' }
  | { entity: 'prop'; entityId: string; field: 'imageAssetId' }
) & { expectedAssetId?: string }

export type EntityImageBinding =
  | ResourceImageBinding
  | { entity: 'shot'; entityId: string; sceneId: string; expectedAssetId?: string; expectedStageReferenceAssetId?: string | null }
  | { entity: 'productionShot'; entityId: string; sceneId: string; expectedImageRevision?: string; expectedStageReferenceAssetId?: string | null }
  | {
      entity: 'productionImage'
      entityId: string
      rollId: string
      sceneId: string
      expectedOperationId: string
    }

const SET_FIELDS = new Set(['imageAssetId', 'topViewAssetId', 'multiViewAssetId'])
const PROP_FIELDS = new Set(['imageAssetId'])

/**
 * 校验并规范化 job 请求里的 binding;非法结构抛 INVALID_REQUEST。
 * undefined 输入(无绑定)返回 undefined。
 */
export function parseEntityImageBinding(value: unknown): EntityImageBinding | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'object') {
    throw new ImageGenError('INVALID_REQUEST', 'binding must be an object')
  }
  const b = value as Record<string, unknown>
  const entityId = b['entityId']
  if (typeof entityId !== 'string' || entityId.length < 1 || entityId.length > 100) {
    throw new ImageGenError('INVALID_REQUEST', 'binding.entityId must be a string of 1..100 chars')
  }
  const expectedAssetId = b['expectedAssetId']
  if (expectedAssetId !== undefined && (
    typeof expectedAssetId !== 'string' || expectedAssetId.length < 1 || expectedAssetId.length > 100
  )) {
    throw new ImageGenError('INVALID_REQUEST', 'binding.expectedAssetId must be a string of 1..100 chars')
  }
  const expected = expectedAssetId === undefined ? {} : { expectedAssetId }
  if (b['entity'] === 'character') {
    if (b['field'] === 'avatarAssetId') return { entity: 'character', entityId, field: 'avatarAssetId', ...expected }
    if (b['field'] === 'lookAsset' && (b['lookAssetRole'] === 'reference' || b['lookAssetRole'] === 'three_view')) {
      return { entity: 'character', entityId, field: 'lookAsset', lookAssetRole: b['lookAssetRole'], ...expected }
    }
    // Only old persisted jobs may carry the retired aliases; all callers now use lookAsset.
    if (b['field'] === 'stylingAssetId' || b['field'] === 'stylingThreeViewAssetId') {
      return {
        entity: 'character', entityId, field: 'lookAsset',
        lookAssetRole: b['field'] === 'stylingAssetId' ? 'reference' : 'three_view',
        ...expected,
      }
    }
  }
  if ((b['entity'] === 'set' || b['entity'] === 'location') && typeof b['field'] === 'string' && SET_FIELDS.has(b['field'])) {
    return {
      entity: 'set',
      entityId,
      field: b['field'] as 'imageAssetId' | 'topViewAssetId' | 'multiViewAssetId',
      ...expected,
    }
  }
  if (b['entity'] === 'prop' && typeof b['field'] === 'string' && PROP_FIELDS.has(b['field'])) {
    return { entity: 'prop', entityId, field: 'imageAssetId', ...expected }
  }
  if (b['entity'] === 'shot') {
    const sceneId = b['sceneId']
    if (typeof sceneId !== 'string' || sceneId.length < 1 || sceneId.length > 100) {
      throw new ImageGenError('INVALID_REQUEST', 'binding.sceneId must be a string of 1..100 chars')
    }
    return { entity: 'shot', entityId, sceneId, ...expected }
  }
  if (b['entity'] === 'productionShot') {
    const sceneId = b['sceneId']
    if (typeof sceneId !== 'string' || sceneId.length < 1 || sceneId.length > 100) {
      throw new ImageGenError('INVALID_REQUEST', 'binding.sceneId must be a string of 1..100 chars')
    }
    const expectedImageRevision = b['expectedImageRevision']
    if (expectedImageRevision !== undefined && (
      typeof expectedImageRevision !== 'string' || expectedImageRevision.length < 1 || expectedImageRevision.length > 500
    )) {
      throw new ImageGenError('INVALID_REQUEST', 'binding.expectedImageRevision must be a string of 1..500 chars')
    }
    return {
      entity: 'productionShot', entityId, sceneId,
      ...(expectedImageRevision === undefined ? {} : { expectedImageRevision }),
    }
  }
  if (b['entity'] === 'productionImage') {
    const rollId = b['rollId']
    const sceneId = b['sceneId']
    const expectedOperationId = b['expectedOperationId']
    if (typeof rollId !== 'string' || rollId.length < 1 || rollId.length > 100) {
      throw new ImageGenError('INVALID_REQUEST', 'binding.rollId must be a string of 1..100 chars')
    }
    if (typeof sceneId !== 'string' || sceneId.length < 1 || sceneId.length > 100) {
      throw new ImageGenError('INVALID_REQUEST', 'binding.sceneId must be a string of 1..100 chars')
    }
    if (
      typeof expectedOperationId !== 'string' ||
      expectedOperationId.length < 1 ||
      expectedOperationId.length > 100
    ) {
      throw new ImageGenError('INVALID_REQUEST', 'binding.expectedOperationId must be a string of 1..100 chars')
    }
    return { entity: 'productionImage', entityId, rollId, sceneId, expectedOperationId }
  }
  throw new ImageGenError(
    'INVALID_REQUEST',
    'binding must be a supported entity image binding',
  )
}

async function applyResourceImageEdit(db: Db, dramaId: string, binding: ResourceImageBinding & { expectedAssetId: string }, assetId: string) {
  const { entityId, expectedAssetId } = binding
  const updatedAt = Date.now()
  if (binding.entity === 'character') {
    if (binding.field === 'lookAsset') {
      const defaultLook = db.select({ id: characterLooks.id }).from(characterLooks).where(and(
        eq(characterLooks.dramaId, dramaId), eq(characterLooks.characterId, entityId), eq(characterLooks.isDefault, true),
      ))
      const slot = db.select({ id: characterLookAssets.id }).from(characterLookAssets).where(and(
        eq(characterLookAssets.dramaId, dramaId),
        inArray(characterLookAssets.lookId, defaultLook),
        eq(characterLookAssets.role, binding.lookAssetRole),
      )).orderBy(asc(characterLookAssets.sortOrder), asc(characterLookAssets.createdAt), asc(characterLookAssets.id)).limit(1)
      return db.update(characterLookAssets).set({ assetId }).where(and(
        inArray(characterLookAssets.id, slot), eq(characterLookAssets.assetId, expectedAssetId),
      )).returning({ id: characterLookAssets.id })
    }
    return db.update(characters).set({ avatarAssetId: assetId, updatedAt }).where(and(
      eq(characters.id, entityId), eq(characters.dramaId, dramaId), eq(characters.avatarAssetId, expectedAssetId),
    )).returning({ id: characters.id })
  }
  if (binding.entity === 'prop') {
    return db.update(props).set({ imageAssetId: assetId, updatedAt }).where(and(
      eq(props.id, entityId), eq(props.dramaId, dramaId), eq(props.imageAssetId, expectedAssetId),
    )).returning({ id: props.id })
  }
  return db.update(sets).set({ [binding.field]: assetId, updatedAt }).where(and(
    eq(sets.id, entityId), eq(sets.dramaId, dramaId), eq(sets[binding.field], expectedAssetId),
  )).returning({ id: sets.id })
}

const setImageSlots = {
  imageAssetId: 'set_scout',
  topViewAssetId: 'set_top_view',
  multiViewAssetId: 'set_multi_view',
} as const

function resourceImageSlot(binding: ResourceImageBinding): ReplaceEntityImageCommand['slot'] {
  if (binding.entity === 'set') return setImageSlots[binding.field]
  if (binding.entity === 'prop') return 'prop'
  if (binding.field === 'avatarAssetId') return 'character_avatar'
  return binding.lookAssetRole === 'reference' ? 'character_styling' : 'character_three_view'
}

type ImageSource = 'generation' | 'replacement' | 'history'
type ImageVersion = { slot: ReplaceEntityImageCommand['slot']; assetId: string | null | undefined }

type LookReference = { source: 'avatar' | 'reference'; assetId: string }

/** Return displaced versions (including cleared derived images), or null for a missing/stale target. */
async function applyResourceImage(
  db: Db, dramaId: string, binding: ResourceImageBinding, assetId: string, source: ImageSource,
  expectedLookReference?: LookReference,
): Promise<ImageVersion[] | null> {
  const { entityId, expectedAssetId } = binding
  const slot = resourceImageSlot(binding)
  if (expectedAssetId !== undefined) {
    const updated = await applyResourceImageEdit(db, dramaId, { ...binding, expectedAssetId }, assetId)
    return updated.length ? [{ slot, assetId: expectedAssetId }] : null
  }

  const now = Date.now()
  const allowed = source === 'history'
    ? exists(entityImageVersionQuery(db, dramaId, { entityId, slot, assetId }))
    : source === 'replacement'
      ? exists(db.select({ id: assets.id }).from(assets).where(and(eq(assets.dramaId, dramaId), eq(assets.id, assetId))))
      : undefined
  if (binding.entity === 'character') {
    const where = and(eq(characters.id, entityId), eq(characters.dramaId, dramaId))
    const [row] = await db.select().from(characters).where(where)
    if (!row) return null
    if (binding.field === 'avatarAssetId') {
      const updated = await db.update(characters).set({ avatarAssetId: assetId, ...(row.avatarAssetId !== assetId ? { updatedAt: now } : {}) })
        .where(and(where, allowed)).returning({ id: characters.id })
      return updated.length ? [{ slot, assetId: row.avatarAssetId }] : null
    }

    const look = await readDefaultLook(db, dramaId, entityId)
    const lookId = look?.id ?? defaultLookId(entityId)
    const role = binding.lookAssetRole
    const roleRows = and(eq(characterLookAssets.dramaId, dramaId), eq(characterLookAssets.lookId, lookId))
    const [primary] = await db.select({ id: characterLookAssets.id, assetId: characterLookAssets.assetId })
      .from(characterLookAssets).where(and(roleRows, eq(characterLookAssets.role, role)))
      .orderBy(asc(characterLookAssets.sortOrder), asc(characterLookAssets.createdAt), asc(characterLookAssets.id)).limit(1)
    const defaultLook = and(eq(characterLooks.dramaId, dramaId), eq(characterLooks.characterId, entityId), eq(characterLooks.isDefault, true))
    const expectedLook = look
      ? exists(db.select({ id: characterLooks.id }).from(characterLooks).where(and(defaultLook, eq(characterLooks.id, lookId))))
      : and(
          notExists(db.select({ id: characterLooks.id }).from(characterLooks).where(defaultLook)),
          notExists(db.select({ id: characterLooks.id }).from(characterLooks).where(and(
            eq(characterLooks.id, lookId), or(ne(characterLooks.dramaId, dramaId), ne(characterLooks.characterId, entityId)),
          ))),
        )
    let sameReference
    if (expectedLookReference?.source === 'avatar') {
      sameReference = eq(characters.avatarAssetId, expectedLookReference.assetId)
    } else if (expectedLookReference) {
      const currentFront = db.select({ assetId: characterLookAssets.assetId }).from(characterLookAssets)
        .where(and(roleRows, eq(characterLookAssets.role, 'reference')))
        .orderBy(asc(characterLookAssets.sortOrder), asc(characterLookAssets.createdAt), asc(characterLookAssets.id)).limit(1)
      sameReference = eq(currentFront, expectedLookReference.assetId)
    }
    const guard = db.update(characters).set({ updatedAt: characters.updatedAt }).where(and(where, allowed, expectedLook, sameReference))
      .returning({ id: characters.id })
    const mutations: Parameters<typeof writeDbBatch>[2] = []
    if (!look) {
      mutations.push(db.insert(characterLooks).values({
        id: lookId, dramaId, characterId: entityId, name: DEFAULT_LOOK_NAME, isDefault: true,
        createdAt: row.createdAt, updatedAt: now,
      }).onConflictDoUpdate({ target: characterLooks.id, set: { isDefault: true, updatedAt: now } }))
    }
    if (primary) {
      mutations.push(db.update(characterLookAssets).set({ assetId }).where(and(roleRows, eq(characterLookAssets.id, primary.id))))
    } else {
      mutations.push(db.insert(characterLookAssets).values({
        id: `lookasset:card:${role}:${lookId}`, dramaId, lookId, assetId, role,
        sortOrder: role === 'reference' ? 0 : 1, createdAt: now,
      }).onConflictDoUpdate({ target: characterLookAssets.id, set: { assetId } }))
    }

    if (await writeDbBatch(db, guard, mutations)) return [{ slot, assetId: primary?.assetId }]
    if (expectedLookReference !== undefined) {
      throw new ImageGenError('REFERENCE_CHANGED', 'The character reference changed. Submit the three-view request again using the current reference.')
    }
    return null
  }

  if (binding.entity === 'prop') {
    const where = and(eq(props.id, entityId), eq(props.dramaId, dramaId))
    const [row] = await db.select().from(props).where(where)
    if (!row) return null
    const updated = await db.update(props).set({ imageAssetId: assetId, ...(row.imageAssetId !== assetId ? { updatedAt: now } : {}) })
      .where(and(where, allowed)).returning({ id: props.id })
    return updated.length ? [{ slot, assetId: row.imageAssetId }] : null
  }

  const where = and(eq(sets.id, entityId), eq(sets.dramaId, dramaId))
  const [row] = await db.select().from(sets).where(where)
  if (!row) return null
  const { mainChanged, topReplaced } = setImageSourceChanges(row, { ...row, [binding.field]: assetId })
  const updated = await db.update(sets).set({
    [binding.field]: assetId,
    ...(mainChanged ? { topViewAssetId: null } : {}),
    ...(mainChanged || topReplaced ? { multiViewAssetId: null } : {}),
    ...(row[binding.field] !== assetId ? { updatedAt: now } : {}),
  }).where(and(where, allowed)).returning({ id: sets.id })
  if (!updated.length) return null
  const displaced: ImageVersion[] = [{ slot, assetId: row[binding.field] }]
  if (mainChanged) displaced.push({ slot: 'set_top_view', assetId: row.topViewAssetId })
  if (mainChanged || topReplaced) displaced.push({ slot: 'set_multi_view', assetId: row.multiViewAssetId })
  return displaced
}

export function createEntityImageBindingApplier(deps: {
  db: Db
  events: EventBus
  sourceUserId?: string
}) {
  const { db, events, sourceUserId = LOCAL_USER_ID } = deps
  return async (
    dramaId: string, binding: EntityImageBinding, assetId: string,
    source: ImageSource = 'generation', generation: { alternatives?: readonly string[]; expectedLookReference?: LookReference } = {},
  ): Promise<boolean> => {
    if (binding.entity === 'shot' || binding.entity === 'productionShot' || binding.entity === 'productionImage') {
      // 分镜与制片图由客户端写 CRDT。
      events.publish({ type: 'entities.changed', dramaId, kinds: ['assets'], sourceUserId })
      return true
    }
    return withEntityImageWrite(db, dramaId, binding.entity, binding.entityId, async () => {
      const displaced = await applyResourceImage(db, dramaId, binding, assetId, source, generation.expectedLookReference)
      if (!displaced) return false
      const slot = resourceImageSlot(binding)
      await recordEntityImageVersions(db, dramaId, sourceUserId, binding.entityId, [
        ...displaced,
        { slot, assetId },
        ...(generation.alternatives ?? []).map((alternative) => ({ slot, assetId: alternative })),
      ])
      const kind = binding.entity === 'character' ? 'characters' : binding.entity === 'set' ? 'sets' : 'props'
      events.publish({ type: 'entities.changed', dramaId, kinds: [kind], sourceUserId })
      return true
    })
  }
}
