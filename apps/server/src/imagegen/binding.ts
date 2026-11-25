import { and, eq } from 'drizzle-orm'
import type { Db } from '../db/index.js'
import { characters, sets, props } from '../db/schema.js'
import { LOCAL_USER_ID } from '../identity.js'
import type { EventBus } from '../realtime/event-bus.js'
import { createAssetReaper } from '../storage/reap.js'
import type { ObjectStorage } from '../storage/types.js'
import { readDefaultLook, syncDefaultLook } from '../entities/looks.js'
import { ImageGenError } from './errors.js'

/**
 * 实体图片回填绑定:声明「这个生图 job 的产物属于哪个实体的哪个图片字段」。
 * 随 job 请求持久化,finalizeJob 时由服务端自动回填——回填责任不再落在
 * 发起方的前端内存里(web 视图、Agent 工具、未来 worker 均由此收口)。
 *
 * shot 变体是特例:分镜数据在客户端 CRDT 里,服务端写不了,只广播
 * entities.changed(['assets']) 唤醒客户端,由客户端回填 shot.assetId。
 * productionShot 同理(制片分镜也在客户端 CRDT,回填 imageAssetId)。
 */
export type EntityImageBinding =
  | { entity: 'character'; entityId: string; field: 'avatarAssetId' }
  | { entity: 'character'; entityId: string; field: 'lookAsset'; lookAssetRole: 'reference' | 'three_view' }
  | { entity: 'set'; entityId: string; field: 'imageAssetId' | 'topViewAssetId' | 'multiViewAssetId' }
  | { entity: 'prop'; entityId: string; field: 'imageAssetId' }
  | { entity: 'shot'; entityId: string; sceneId: string; expectedAssetId?: string }
  | { entity: 'productionShot'; entityId: string; sceneId: string }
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
  if (b['entity'] === 'character') {
    if (b['field'] === 'avatarAssetId') return { entity: 'character', entityId, field: 'avatarAssetId' }
    if (b['field'] === 'lookAsset' && (b['lookAssetRole'] === 'reference' || b['lookAssetRole'] === 'three_view')) {
      return { entity: 'character', entityId, field: 'lookAsset', lookAssetRole: b['lookAssetRole'] }
    }
    // Only old persisted jobs may carry the retired aliases; all callers now use lookAsset.
    if (b['field'] === 'stylingAssetId' || b['field'] === 'stylingThreeViewAssetId') {
      return {
        entity: 'character', entityId, field: 'lookAsset',
        lookAssetRole: b['field'] === 'stylingAssetId' ? 'reference' : 'three_view',
      }
    }
  }
  if ((b['entity'] === 'set' || b['entity'] === 'location') && typeof b['field'] === 'string' && SET_FIELDS.has(b['field'])) {
    return {
      entity: 'set',
      entityId,
      field: b['field'] as 'imageAssetId' | 'topViewAssetId' | 'multiViewAssetId',
    }
  }
  if (b['entity'] === 'prop' && typeof b['field'] === 'string' && PROP_FIELDS.has(b['field'])) {
    return { entity: 'prop', entityId, field: 'imageAssetId' }
  }
  if (b['entity'] === 'shot') {
    const sceneId = b['sceneId']
    if (typeof sceneId !== 'string' || sceneId.length < 1 || sceneId.length > 100) {
      throw new ImageGenError('INVALID_REQUEST', 'binding.sceneId must be a string of 1..100 chars')
    }
    const expectedAssetId = b['expectedAssetId']
    if (expectedAssetId !== undefined && (
      typeof expectedAssetId !== 'string' || expectedAssetId.length < 1 || expectedAssetId.length > 100
    )) {
      throw new ImageGenError('INVALID_REQUEST', 'binding.expectedAssetId must be a string of 1..100 chars')
    }
    return { entity: 'shot', entityId, sceneId, ...(expectedAssetId !== undefined ? { expectedAssetId } : {}) }
  }
  if (b['entity'] === 'productionShot') {
    const sceneId = b['sceneId']
    if (typeof sceneId !== 'string' || sceneId.length < 1 || sceneId.length > 100) {
      throw new ImageGenError('INVALID_REQUEST', 'binding.sceneId must be a string of 1..100 chars')
    }
    return { entity: 'productionShot', entityId, sceneId }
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

/**
 * finalizeJob 的回填动作:把新 asset 写入实体图片字段、回收被替换的旧图、
 * 广播 entities.changed(所有在线客户端经 SSE 刷新)。绑定目标在 job 运行
 * 期间被删除时静默跳过(资产已落库,可在资产列表找回)。
 */
export function createEntityImageBindingApplier(deps: {
  db: Db
  storage: ObjectStorage
  events: EventBus
  sourceUserId?: string
}): (dramaId: string, binding: EntityImageBinding, assetId: string, source?: 'generation' | 'replacement') => Promise<boolean> {
  const { db, storage, events, sourceUserId = LOCAL_USER_ID } = deps
  const reaper = createAssetReaper(db, storage)
  return async (dramaId, binding, assetId, source = 'generation') => {
    if (binding.entity === 'shot' || binding.entity === 'productionShot' || binding.entity === 'productionImage') {
      // 分镜/制片分镜在客户端 CRDT,服务端写不了对应字段:广播 assets 事件唤醒
      // 各客户端的回填监听(useShotBindingBackfill),由客户端写 CRDT。
      events.publish({
        type: 'entities.changed',
        dramaId,
        kinds: ['assets'],
        sourceUserId,
      })
      return true
    }
    if (binding.entity === 'character') {
      const where = and(eq(characters.id, binding.entityId), eq(characters.dramaId, dramaId))
      const row = (await db.select().from(characters).where(where))[0]
      if (!row) return false
      if (binding.field === 'lookAsset') {
        // 定妆照/三视图的权威存储是默认造型表,不再回写 characters 旧列。
        const look = await readDefaultLook(db, dramaId, binding.entityId)
        const referenceAssetId = look?.assets.find((asset) => asset.role === 'reference')?.assetId
        const threeViewAssetId = look?.assets.find((asset) => asset.role === 'three_view')?.assetId
        const currentLookAssetId = binding.lookAssetRole === 'reference' ? referenceAssetId : threeViewAssetId
        if (currentLookAssetId !== assetId) {
          const priorLookAssetIds = [referenceAssetId, threeViewAssetId].filter(
            (id): id is string => id !== undefined && id !== assetId,
          )
          await syncDefaultLook(db, {
            dramaId,
            characterId: binding.entityId,
            stylingNote: look?.stylingNote ?? null,
            referenceAssetId: binding.lookAssetRole === 'reference' ? assetId : (referenceAssetId ?? null),
            threeViewAssetId: binding.lookAssetRole === 'three_view'
              ? assetId
              : source === 'replacement' ? null : (threeViewAssetId ?? null),
            createdAt: row.createdAt,
          })
          for (const oldLookAssetId of new Set(priorLookAssetIds)) {
            await reaper(oldLookAssetId)
          }
        }
        events.publish({
          type: 'entities.changed',
          dramaId,
          kinds: ['characters'],
          sourceUserId,
        })
        return true
      }
      if (row.avatarAssetId !== assetId) {
        await db
          .update(characters)
          .set({ avatarAssetId: assetId, updatedAt: Date.now() })
          .where(where)
        await reaper(row.avatarAssetId)
      }
      events.publish({
        type: 'entities.changed',
        dramaId,
        kinds: ['characters'],
        sourceUserId,
      })
      return true
    }
    if (binding.entity === 'prop') {
      const where = and(eq(props.id, binding.entityId), eq(props.dramaId, dramaId))
      const row = (await db.select().from(props).where(where))[0]
      if (!row) return false
      if (row[binding.field] === assetId) {
        events.publish({
          type: 'entities.changed',
          dramaId,
          kinds: ['props'],
          sourceUserId,
        })
        return true
      }
      const previous = row[binding.field]
      await db.update(props).set({ [binding.field]: assetId, updatedAt: Date.now() }).where(where)
      await reaper(previous)
      events.publish({
        type: 'entities.changed',
        dramaId,
        kinds: ['props'],
        sourceUserId,
      })
      return true
    }
    if (binding.entity === 'set') {
      const where = and(eq(sets.id, binding.entityId), eq(sets.dramaId, dramaId))
      const row = (await db.select().from(sets).where(where))[0]
      if (!row) return false
      if (row[binding.field] === assetId) {
        events.publish({
          type: 'entities.changed',
          dramaId,
          kinds: ['sets'],
          sourceUserId,
        })
        return true
      }
      const previous = row[binding.field]
      const replacingMain = binding.field === 'imageAssetId'
      const replacingTop = binding.field === 'topViewAssetId' && row.topViewAssetId !== null
      await db.update(sets)
        .set({
          [binding.field]: assetId,
          ...(replacingMain ? { topViewAssetId: null, multiViewAssetId: null } : {}),
          ...(replacingTop ? { multiViewAssetId: null } : {}),
          updatedAt: Date.now(),
        })
        .where(where)
      const orphaned = [
        previous,
        ...(replacingMain ? [row.topViewAssetId, row.multiViewAssetId] : []),
        ...(replacingTop ? [row.multiViewAssetId] : []),
      ]
      for (const oldAssetId of new Set(orphaned)) await reaper(oldAssetId)
      events.publish({
        type: 'entities.changed',
        dramaId,
        kinds: ['sets'],
        sourceUserId,
      })
      return true
    }
    // 未识别的变体(解析器已拦截)不回填,不落到某个实体表的默认分支。
    return false
  }
}
