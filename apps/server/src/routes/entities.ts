import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { and, asc, eq, exists, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { CharacterLookSchema, CharacterSchema, SetSchema, PropSchema, WorldbuildingSettingSchema, setImageSourceChanges } from '@dreamloom/script-core'
import type { Character, EntityRelation, ReplaceEntityImageCommand, Set, Prop, WorldbuildingSetting } from '@dreamloom/script-core'
import {
  assets,
  characterLookAssets,
  characterLooks,
  characterRelations,
  characters,
  scene3dScenes,
  setRelations,
  sets,
  props,
  worldbuildingSettings,
} from '../db/schema.js'
import {
  isLookAssetRole,
  listCharacterLooks,
  readDefaultLook,
  readDefaultLooks,
  syncDefaultLook,
  type CharacterLookDto,
} from '../entities/looks.js'
import { withEntityImageWrite } from '../entities/image-write.js'
import { recordEntityImageVersions, removeEntityImageHistory, removeEntityImageVersion } from '../imagegen/history.js'
import { createAssetReaper } from '../storage/reap.js'
import type { EntityChangeKind } from '../realtime/event-bus.js'
import { requireTenant } from '../tenancy.js'
import { stageCloneVisible } from '../stage/blobs.js'

function invalidBody(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: { code: 'INVALID_BODY', message } })
}

// ─── DTO ↔ row mapping ───────────────────────────────────────────────────────

type CharacterRow = typeof characters.$inferSelect

function characterToDto(row: CharacterRow, look?: CharacterLookDto): Character {
  return {
    id: row.id as Character['id'],
    name: row.name,
    color: row.color,
    ...(row.avatarAssetId != null ? { avatarAssetId: row.avatarAssetId } : {}),
    ...(look ? {
      look: CharacterLookSchema.parse({
        id: look.id,
        name: look.name,
        ...(look.stylingNote != null ? { stylingNote: look.stylingNote } : {}),
        isDefault: look.isDefault,
        assets: look.assets,
      }),
    } : {}),
    ...(row.bio != null ? { bio: row.bio } : {}),
    ...(row.appearance != null ? { appearance: row.appearance } : {}),
    ...(row.age != null ? { age: row.age } : {}),
    ...(row.gender != null ? { gender: row.gender } : {}),
    ...(row.occupation != null ? { occupation: row.occupation } : {}),
    createdAt: row.createdAt,
  }
}

type SetRow = typeof sets.$inferSelect

function setToDto(row: SetRow): Set {
  return {
    id: row.id as Set['id'],
    name: row.name,
    ...(row.description != null ? { description: row.description } : {}),
    ...(row.imageAssetId != null ? { imageAssetId: row.imageAssetId } : {}),
    ...(row.topViewAssetId != null ? { topViewAssetId: row.topViewAssetId } : {}),
    ...(row.multiViewAssetId != null ? { multiViewAssetId: row.multiViewAssetId } : {}),
    ...(row.stageSceneId != null ? { stageSceneId: row.stageSceneId } : {}),
    ...(row.groupName != null ? { groupName: row.groupName } : {}),
    createdAt: row.createdAt,
  }
}

type PropRow = typeof props.$inferSelect

function propToDto(row: PropRow): Prop {
  return {
    id: row.id as Prop['id'],
    name: row.name,
    ...(row.category != null ? { category: row.category } : {}),
    ...(row.description != null ? { description: row.description } : {}),
    ...(row.imageAssetId != null ? { imageAssetId: row.imageAssetId } : {}),
    createdAt: row.createdAt,
  }
}

type WorldbuildingSettingRow = typeof worldbuildingSettings.$inferSelect

function worldbuildingSettingToDto(row: WorldbuildingSettingRow): WorldbuildingSetting {
  return {
    id: row.id as WorldbuildingSetting['id'],
    name: row.name,
    content: row.content,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
  }
}

/** Relations are undirected; from/to is storage order only. */
function relationToDto(row: {
  id: string
  fromId: string
  toId: string
  label: string
  createdAt: number
}): EntityRelation {
  return { id: row.id, fromId: row.fromId, toId: row.toId, label: row.label, createdAt: row.createdAt }
}

type CharacterRelationRow = typeof characterRelations.$inferInsert
type SetRelationRow = typeof setRelations.$inferInsert

function relationToRow(
  dramaId: string,
  relation: EntityRelation,
  kind: 'character',
): CharacterRelationRow
function relationToRow(
  dramaId: string,
  relation: EntityRelation,
  kind: 'set',
): SetRelationRow
function relationToRow(
  dramaId: string,
  relation: EntityRelation,
  kind: 'character' | 'set',
): CharacterRelationRow | SetRelationRow {
  const base = {
    id: relation.id,
    dramaId,
    label: relation.label,
    createdAt: relation.createdAt,
  }
  return kind === 'character'
    ? { ...base, fromCharacterId: relation.fromId, toCharacterId: relation.toId }
    : { ...base, fromSetId: relation.fromId, toSetId: relation.toId }
}

function isEntityRelationDto(body: unknown): body is EntityRelation {
  if (typeof body !== 'object' || body === null) return false
  const b = body as Record<string, unknown>
  return (
    typeof b.id === 'string' &&
    typeof b.fromId === 'string' &&
    typeof b.toId === 'string' &&
    typeof b.label === 'string' &&
    typeof b.createdAt === 'number'
  )
}

type ImageSlotChange = {
  slot: ReplaceEntityImageCommand['slot']
  previous: string | null | undefined
  current: string | null | undefined
  keepWhenCleared?: boolean
}

function lookSlotChanges(
  previous: Pick<CharacterLookDto, 'assets'> | undefined,
  current: Pick<CharacterLookDto, 'assets'> | undefined,
  switchedLook = false,
): ImageSlotChange[] {
  const oldReference = previous?.assets.find((a) => a.role === 'reference')?.assetId
  const newReference = current?.assets.find((a) => a.role === 'reference')?.assetId
  const slots = { reference: 'character_styling', three_view: 'character_three_view' } as const
  return (['reference', 'three_view'] as const).flatMap<ImageSlotChange>((role) => {
    const next = current?.assets.find((asset) => asset.role === role)?.assetId
    const oldAssets = previous?.assets.filter((asset) => asset.role === role) ?? []
    const keepWhenCleared = switchedLook || (role === 'three_view' && newReference !== undefined && oldReference !== newReference)
    if (next === undefined) {
      return oldAssets.map(({ assetId }) => ({ slot: slots[role], previous: assetId, current: next, keepWhenCleared }))
    }
    return [{ slot: slots[role], previous: oldAssets[0]?.assetId, current: next, keepWhenCleared }]
  })
}

// ─── Routes ──────────────────────────────────────────────────────────────────

export function entityRoutes(app: FastifyInstance) {
  const db = app.db
  const reaper = createAssetReaper(db, app.storage)

  function editCard(
    kind: 'character' | 'set' | 'prop',
    handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>,
  ) {
    return (request: FastifyRequest, reply: FastifyReply) => {
      const { dramaId, id } = request.params as { dramaId: string; id: string }
      return withEntityImageWrite(db, dramaId, kind, id, () => handler(request, reply))
    }
  }

  async function saveImageChanges(request: FastifyRequest, entityId: string, changes: ImageSlotChange[]) {
    const { dramaId, userId } = requireTenant(request)
    const versions = changes.flatMap(({ slot, previous, current, keepWhenCleared }) =>
      current || keepWhenCleared ? [{ slot, assetId: previous }, { slot, assetId: current }] : [],
    )
    await recordEntityImageVersions(db, dramaId, userId, entityId, versions)
    for (const { slot, previous, current, keepWhenCleared } of changes) {
      if (previous && !current && !keepWhenCleared) {
        await removeEntityImageVersion(db, dramaId, entityId, slot, previous)
        await reaper(previous, dramaId)
      }
    }
  }

  async function releaseImages(
    dramaId: string, kind: 'character' | 'set' | 'prop', entityId: string, current: (string | null)[],
  ) {
    const history = await removeEntityImageHistory(db, dramaId, kind, entityId)
    for (const assetId of new globalThis.Set([...current, ...history])) await reaper(assetId, dramaId)
  }

  // 写成功后广播「哪些类别脏了」;Agent 工具经 inject 走同批路由,一并覆盖。
  const publishChanged = (request: FastifyRequest, kinds: EntityChangeKind[]) => {
    const tenant = requireTenant(request)
    app.events.publish({
      type: 'entities.changed',
      dramaId: tenant.dramaId,
      kinds,
      sourceUserId: tenant.userId,
    })
  }

  // NOTE: relation routes are registered BEFORE /characters/:id and
  // /sets/:id so the static `relations` segment can never be shadowed.

  // GET /api/dramas/:dramaId/characters/relations
  app.get('/api/dramas/:dramaId/characters/relations', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const rows = await db
      .select({
        id: characterRelations.id,
        fromId: characterRelations.fromCharacterId,
        toId: characterRelations.toCharacterId,
        label: characterRelations.label,
        createdAt: characterRelations.createdAt,
      })
      .from(characterRelations)
      .where(eq(characterRelations.dramaId, dramaId))
      .orderBy(asc(characterRelations.createdAt))
    return { relations: rows.map(relationToDto) }
  })

  // PUT /api/dramas/:dramaId/characters/relations/:id (upsert)
  app.put('/api/dramas/:dramaId/characters/relations/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    if (!isEntityRelationDto(request.body)) return invalidBody(reply, 'invalid relation body')
    const row = relationToRow(dramaId, request.body, 'character')
    const written = await db
      .insert(characterRelations)
      .values({ ...row, id })
      .onConflictDoUpdate({
        target: characterRelations.id,
        set: { ...row, id },
        setWhere: eq(characterRelations.dramaId, dramaId),
      })
      .returning({ id: characterRelations.id })
    if (written.length === 0) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'relation not found' } })
    publishChanged(request, ['characterRelations'])
    return reply.code(204).send()
  })

  // DELETE /api/dramas/:dramaId/characters/relations/:id
  app.delete('/api/dramas/:dramaId/characters/relations/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    await db
      .delete(characterRelations)
      .where(and(eq(characterRelations.dramaId, dramaId), eq(characterRelations.id, id)))
    publishChanged(request, ['characterRelations'])
    return reply.code(204).send()
  })

  // GET /api/dramas/:dramaId/characters
  app.get('/api/dramas/:dramaId/characters', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const rows = await db
      .select()
      .from(characters)
      .where(eq(characters.dramaId, dramaId))
      .orderBy(asc(characters.createdAt))
    const looks = await readDefaultLooks(db, dramaId, rows.map((row) => row.id))
    return { characters: rows.map((row) => characterToDto(row, looks.get(row.id))) }
  })

  // GET /api/dramas/:dramaId/characters/:id/looks
  app.get('/api/dramas/:dramaId/characters/:id/looks', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const character = (
      await db.select({ id: characters.id }).from(characters).where(and(eq(characters.id, id), eq(characters.dramaId, dramaId)))
    )[0]
    if (!character) {
      return reply.code(404).send({ error: { code: 'CHARACTER_NOT_FOUND', message: 'character not found' } })
    }
    return { looks: await listCharacterLooks(db, dramaId, id) }
  })

  // PUT /api/dramas/:dramaId/characters/:id/looks/:lookId (upsert)
  // 数据层多造型入口;本期前端只编辑默认造型。
  app.put('/api/dramas/:dramaId/characters/:id/looks/:lookId', editCard('character', async (request, reply) => {
    const { dramaId, id, lookId } = request.params as { dramaId: string; id: string; lookId: string }
    const body = request.body
    if (typeof body !== 'object' || body === null) return invalidBody(reply, 'invalid look body')
    const b = body as Record<string, unknown>
    if (typeof b['name'] !== 'string' || b['name'].trim().length === 0 || b['name'].length > 40) {
      return invalidBody(reply, 'look name must be 1..40 chars')
    }
    if (b['stylingNote'] !== undefined && b['stylingNote'] !== null && typeof b['stylingNote'] !== 'string') {
      return invalidBody(reply, 'stylingNote must be a string or null')
    }
    if (typeof b['isDefault'] !== 'boolean') return invalidBody(reply, 'isDefault must be a boolean')
    if (!Array.isArray(b['assets'])) return invalidBody(reply, 'assets must be an array')
    const rawAssets = b['assets'] as unknown[]
    if (rawAssets.length > 8) return invalidBody(reply, 'a look accepts at most 8 assets')
    const assetsById = new Map<string, { assetId: string; role: 'frontal' | 'reference' | 'three_view'; sortOrder: number }>()
    for (const [index, entry] of rawAssets.entries()) {
      if (typeof entry !== 'object' || entry === null) return invalidBody(reply, `assets[${index}] must be an object`)
      const a = entry as Record<string, unknown>
      if (typeof a['assetId'] !== 'string' || a['assetId'].length === 0 || a['assetId'].length > 100) {
        return invalidBody(reply, `assets[${index}].assetId must be an id string`)
      }
      if (!isLookAssetRole(a['role'])) return invalidBody(reply, `assets[${index}].role is invalid`)
      const sortOrder = typeof a['sortOrder'] === 'number' && Number.isInteger(a['sortOrder']) ? a['sortOrder'] : index
      if (assetsById.has(a['assetId'])) return invalidBody(reply, `duplicate look asset: ${a['assetId']}`)
      assetsById.set(a['assetId'], { assetId: a['assetId'], role: a['role'], sortOrder })
    }
    const character = (
      await db.select({ id: characters.id }).from(characters).where(and(eq(characters.id, id), eq(characters.dramaId, dramaId)))
    )[0]
    if (!character) {
      return reply.code(404).send({ error: { code: 'CHARACTER_NOT_FOUND', message: 'character not found' } })
    }
    const assetIds = [...assetsById.keys()]
    if (assetIds.length > 0) {
      const owned = await db
        .select({ id: assets.id, mimeType: assets.mimeType })
        .from(assets)
        .where(and(eq(assets.dramaId, dramaId), inArray(assets.id, assetIds)))
      if (owned.length !== assetIds.length) return invalidBody(reply, 'look assets must belong to this drama')
      if (owned.some((asset) => !asset.mimeType.startsWith('image/'))) {
        return invalidBody(reply, 'look assets must be images')
      }
    }

    const now = Date.now()
    const prior = (
      await db.select().from(characterLooks).where(and(eq(characterLooks.id, lookId), eq(characterLooks.dramaId, dramaId)))
    )[0]
    if (prior && prior.characterId !== id) return invalidBody(reply, 'look does not belong to this character')
    const editsDefault = b['isDefault'] || prior?.isDefault
    const previousDefault = editsDefault ? await readDefaultLook(db, dramaId, id) : undefined
    if (b['isDefault']) {
      await db
        .update(characterLooks)
        .set({ isDefault: false, updatedAt: now })
        .where(and(eq(characterLooks.dramaId, dramaId), eq(characterLooks.characterId, id)))
    }
    const values = {
      id: lookId,
      dramaId,
      characterId: id,
      name: b['name'].trim(),
      stylingNote: typeof b['stylingNote'] === 'string' ? b['stylingNote'] : null,
      isDefault: b['isDefault'],
      createdAt: prior?.createdAt ?? now,
      updatedAt: now,
    }
    if (prior) {
      await db.update(characterLooks).set(values).where(and(eq(characterLooks.id, lookId), eq(characterLooks.dramaId, dramaId)))
    } else {
      await db.insert(characterLooks).values(values)
    }
    await db.delete(characterLookAssets).where(and(eq(characterLookAssets.dramaId, dramaId), eq(characterLookAssets.lookId, lookId)))
    if (assetsById.size > 0) {
      await db.insert(characterLookAssets).values(
        [...assetsById.values()].map((asset, index) => ({
          id: `lookasset_${lookId}_${index}`,
          dramaId,
          lookId,
          assetId: asset.assetId,
          role: asset.role,
          sortOrder: asset.sortOrder,
          createdAt: now,
        })),
      )
    }
    const looks = await listCharacterLooks(db, dramaId, id)
    if (editsDefault) {
      const currentDefault = looks.find((look) => look.isDefault)
      await saveImageChanges(request, id, lookSlotChanges(previousDefault, currentDefault, previousDefault?.id !== currentDefault?.id))
    }
    publishChanged(request, ['characters'])
    return { look: looks.find((look) => look.id === lookId) ?? null }
  }))

  // PUT /api/dramas/:dramaId/characters/:id (upsert, body is full Character)
  app.put('/api/dramas/:dramaId/characters/:id', editCard('character', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const parsed = CharacterSchema.safeParse(request.body)
    if (!parsed.success) return invalidBody(reply, 'invalid character body')
    const c = parsed.data
    const prior = (
      await db
        .select()
        .from(characters)
        .where(and(eq(characters.id, id), eq(characters.dramaId, dramaId)))
    )[0]
    const priorLook = prior ? await readDefaultLook(db, dramaId, id) : undefined
    const values = {
      id,
      dramaId,
      name: c.name,
      color: c.color,
      bio: c.bio ?? null,
      appearance: c.appearance ?? null,
      age: c.age ?? null,
      gender: c.gender ?? null,
      occupation: c.occupation ?? null,
      avatarAssetId: c.avatarAssetId ?? null,
      createdAt: c.createdAt,
      updatedAt: c.createdAt,
    }
    const written = await db.insert(characters).values(values).onConflictDoUpdate({
      target: characters.id, set: { ...values, updatedAt: Date.now() }, setWhere: eq(characters.dramaId, dramaId),
    }).returning({ id: characters.id })
    if (written.length === 0) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'entity not found' } })
    // 角色更新只同步默认造型的说明与标准图片，保留额外卖点图。
    await syncDefaultLook(db, {
      dramaId,
      characterId: id,
      stylingNote: c.look?.stylingNote ?? null,
      referenceAssetId: c.look?.assets.find((asset) => asset.role === 'reference')?.assetId ?? null,
      threeViewAssetId: c.look?.assets.find((asset) => asset.role === 'three_view')?.assetId ?? null,
      createdAt: c.createdAt,
    })
    await saveImageChanges(request, id, [
      { slot: 'character_avatar', previous: prior?.avatarAssetId, current: values.avatarAssetId },
      ...lookSlotChanges(priorLook, c.look),
    ])
    publishChanged(request, ['characters'])
    return reply.code(204).send()
  }))

  // DELETE /api/dramas/:dramaId/characters/:id
  app.delete('/api/dramas/:dramaId/characters/:id', editCard('character', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const prior = (
      await db
        .select()
        .from(characters)
        .where(and(eq(characters.id, id), eq(characters.dramaId, dramaId)))
    )[0]
    const lookIds = (
      await db
        .select({ id: characterLooks.id })
        .from(characterLooks)
        .where(and(eq(characterLooks.dramaId, dramaId), eq(characterLooks.characterId, id)))
    ).map((look) => look.id)
    const lookAssetIds = lookIds.length === 0
      ? []
      : (
          await db
            .select({ assetId: characterLookAssets.assetId })
            .from(characterLookAssets)
            .where(and(eq(characterLookAssets.dramaId, dramaId), inArray(characterLookAssets.lookId, lookIds)))
        ).map((row) => row.assetId)
    if (lookIds.length > 0) {
      await db
        .delete(characterLookAssets)
        .where(and(eq(characterLookAssets.dramaId, dramaId), inArray(characterLookAssets.lookId, lookIds)))
    }
    await db
      .delete(characterLooks)
      .where(and(eq(characterLooks.dramaId, dramaId), eq(characterLooks.characterId, id)))
    await db
      .delete(characters)
      .where(and(eq(characters.dramaId, dramaId), eq(characters.id, id)))
    if (prior) {
      await releaseImages(dramaId, 'character', id, [prior.avatarAssetId, ...lookAssetIds])
    }
    publishChanged(request, ['characters'])
    return reply.code(204).send()
  }))

  // GET /api/dramas/:dramaId/sets/relations
  app.get('/api/dramas/:dramaId/sets/relations', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const rows = await db
      .select({
        id: setRelations.id,
        fromId: setRelations.fromSetId,
        toId: setRelations.toSetId,
        label: setRelations.label,
        createdAt: setRelations.createdAt,
      })
      .from(setRelations)
      .where(eq(setRelations.dramaId, dramaId))
      .orderBy(asc(setRelations.createdAt))
    return { relations: rows.map(relationToDto) }
  })

  // PUT /api/dramas/:dramaId/sets/relations/:id (upsert)
  app.put('/api/dramas/:dramaId/sets/relations/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    if (!isEntityRelationDto(request.body)) return invalidBody(reply, 'invalid relation body')
    const row = relationToRow(dramaId, request.body, 'set')
    const written = await db
      .insert(setRelations)
      .values({ ...row, id })
      .onConflictDoUpdate({
        target: setRelations.id,
        set: { ...row, id },
        setWhere: eq(setRelations.dramaId, dramaId),
      })
      .returning({ id: setRelations.id })
    if (written.length === 0) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'relation not found' } })
    publishChanged(request, ['setRelations'])
    return reply.code(204).send()
  })

  // DELETE /api/dramas/:dramaId/sets/relations/:id
  app.delete('/api/dramas/:dramaId/sets/relations/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    await db
      .delete(setRelations)
      .where(and(eq(setRelations.dramaId, dramaId), eq(setRelations.id, id)))
    publishChanged(request, ['setRelations'])
    return reply.code(204).send()
  })

  // GET /api/dramas/:dramaId/sets
  app.get('/api/dramas/:dramaId/sets', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const rows = await db
      .select()
      .from(sets)
      .where(eq(sets.dramaId, dramaId))
      .orderBy(asc(sets.createdAt))
    return { sets: rows.map(setToDto) }
  })

  app.put('/api/dramas/:dramaId/sets/:id/stage', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const parsed = z.object({ sceneId: z.string().min(1).max(128).nullable() }).strict().safeParse(request.body)
    if (!parsed.success) return invalidBody(reply, 'invalid set stage binding')
    const { sceneId } = parsed.data
    const visibleScene = sceneId === null ? undefined : exists(db.select({ id: scene3dScenes.id }).from(scene3dScenes).where(and(
      eq(scene3dScenes.id, sceneId),
      eq(scene3dScenes.dramaId, dramaId),
      eq(scene3dScenes.scope, 'drama'),
      stageCloneVisible(db, scene3dScenes.cloneGroupId),
    )))
    const [updated] = await db.update(sets).set({ stageSceneId: sceneId, updatedAt: Date.now() })
      .where(and(eq(sets.id, id), eq(sets.dramaId, dramaId), visibleScene))
      .returning({ id: sets.id })
    if (!updated) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'set or scene not found' } })
    publishChanged(request, ['sets'])
    return reply.code(204).send()
  })

  // PUT /api/dramas/:dramaId/sets/:id (upsert, body is full Set)
  app.put('/api/dramas/:dramaId/sets/:id', editCard('set', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const parsed = SetSchema.safeParse(request.body)
    if (!parsed.success) return invalidBody(reply, 'invalid set body')
    const l = parsed.data
    const prior = (
      await db
        .select()
        .from(sets)
        .where(and(eq(sets.id, id), eq(sets.dramaId, dramaId)))
    )[0]
    const nextImageAssetId = l.imageAssetId ?? null
    const nextTopViewAssetId = l.topViewAssetId ?? null
    const { mainChanged, topReplaced } = setImageSourceChanges(prior, l)
    const values = {
      id,
      dramaId,
      name: l.name,
      description: l.description ?? null,
      groupName: l.groupName ?? null,
      imageAssetId: nextImageAssetId,
      topViewAssetId: mainChanged ? null : nextTopViewAssetId,
      multiViewAssetId: mainChanged || topReplaced ? null : (l.multiViewAssetId ?? null),
      createdAt: l.createdAt,
      updatedAt: l.createdAt,
    }
    const written = await db.insert(sets).values(values).onConflictDoUpdate({
      target: sets.id, set: { ...values, updatedAt: Date.now() }, setWhere: eq(sets.dramaId, dramaId),
    }).returning({ id: sets.id })
    if (written.length === 0) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'entity not found' } })
    const replacedMain = mainChanged && nextImageAssetId !== null
    await saveImageChanges(request, id, [
      { slot: 'set_scout', previous: prior?.imageAssetId, current: values.imageAssetId },
      { slot: 'set_top_view', previous: prior?.topViewAssetId, current: values.topViewAssetId, keepWhenCleared: replacedMain },
      { slot: 'set_multi_view', previous: prior?.multiViewAssetId, current: values.multiViewAssetId, keepWhenCleared: replacedMain || topReplaced },
    ])
    publishChanged(request, ['sets'])
    return reply.code(204).send()
  }))

  // DELETE /api/dramas/:dramaId/sets/:id
  app.delete('/api/dramas/:dramaId/sets/:id', editCard('set', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const prior = (
      await db
        .select()
        .from(sets)
        .where(and(eq(sets.id, id), eq(sets.dramaId, dramaId)))
    )[0]
    await db
      .delete(sets)
      .where(and(eq(sets.dramaId, dramaId), eq(sets.id, id)))
    if (prior) await releaseImages(dramaId, 'set', id, [prior.imageAssetId, prior.topViewAssetId, prior.multiViewAssetId])
    publishChanged(request, ['sets'])
    return reply.code(204).send()
  }))

  // GET /api/dramas/:dramaId/props
  app.get('/api/dramas/:dramaId/props', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const rows = await db.select().from(props)
      .where(eq(props.dramaId, dramaId)).orderBy(asc(props.createdAt))
    return { props: rows.map(propToDto) }
  })

  // PUT /api/dramas/:dramaId/props/:id (upsert, body is full Prop)
  app.put('/api/dramas/:dramaId/props/:id', editCard('prop', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const parsed = PropSchema.safeParse(request.body)
    if (!parsed.success) return invalidBody(reply, 'invalid prop body')
    const p = parsed.data
    if (p.imageAssetId !== undefined) {
      const asset = (await db.select({ dramaId: assets.dramaId }).from(assets)
        .where(eq(assets.id, p.imageAssetId)))[0]
      if (asset && asset.dramaId !== dramaId) {
        return invalidBody(reply, 'prop image asset does not belong to drama')
      }
    }
    const prior = (await db.select().from(props).where(and(eq(props.id, id), eq(props.dramaId, dramaId))))[0]
    const values = { id, dramaId, name: p.name, category: p.category ?? null,
      description: p.description ?? null, imageAssetId: p.imageAssetId ?? null,
      createdAt: p.createdAt, updatedAt: Date.now() }
    // setWhere 与 worldbuilding-settings 同理:同 id 属于别的 drama 时冲突不生效,
    // 返回空即 404,杜绝跨 drama 主键抢占。
    const written = await db.insert(props).values(values).onConflictDoUpdate({
      target: props.id, set: values, setWhere: eq(props.dramaId, dramaId),
    }).returning({ id: props.id })
    if (written.length === 0) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'prop not found' } })
    await saveImageChanges(request, id, [{ slot: 'prop', previous: prior?.imageAssetId, current: values.imageAssetId }])
    publishChanged(request, ['props'])
    return reply.code(204).send()
  }))

  // DELETE /api/dramas/:dramaId/props/:id
  app.delete('/api/dramas/:dramaId/props/:id', editCard('prop', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const prior = (await db.select().from(props).where(and(eq(props.id, id), eq(props.dramaId, dramaId))))[0]
    await db.delete(props).where(and(eq(props.dramaId, dramaId), eq(props.id, id)))
    if (prior) await releaseImages(dramaId, 'prop', id, [prior.imageAssetId])
    publishChanged(request, ['props'])
    return reply.code(204).send()
  }))

  app.get('/api/dramas/:dramaId/worldbuilding-settings', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const rows = await db.select().from(worldbuildingSettings)
      .where(eq(worldbuildingSettings.dramaId, dramaId))
      .orderBy(asc(worldbuildingSettings.sortOrder), asc(worldbuildingSettings.createdAt), asc(worldbuildingSettings.id))
    return { worldbuildingSettings: rows.map(worldbuildingSettingToDto) }
  })

  app.put('/api/dramas/:dramaId/worldbuilding-settings/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const parsed = WorldbuildingSettingSchema.safeParse(request.body)
    if (!parsed.success) return invalidBody(reply, 'invalid worldbuilding setting body')
    const setting = parsed.data
    const values = { ...setting, id, dramaId, updatedAt: Date.now() }
    const written = await db.insert(worldbuildingSettings).values(values).onConflictDoUpdate({
      target: worldbuildingSettings.id,
      set: { ...setting, id, updatedAt: values.updatedAt },
      setWhere: eq(worldbuildingSettings.dramaId, dramaId),
    }).returning({ id: worldbuildingSettings.id })
    if (written.length === 0) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'worldbuilding setting not found' } })
    }
    publishChanged(request, ['worldbuildingSettings'])
    return reply.code(204).send()
  })

  app.delete('/api/dramas/:dramaId/worldbuilding-settings/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    await db.delete(worldbuildingSettings).where(and(
      eq(worldbuildingSettings.dramaId, dramaId),
      eq(worldbuildingSettings.id, id),
    ))
    publishChanged(request, ['worldbuildingSettings'])
    return reply.code(204).send()
  })
}
