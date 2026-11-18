import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { CharacterSchema, LocationSchema, PropSchema, WorldSettingSchema } from '@dreamloom/script-core'
import type { Character, EntityRelation, Location, Prop, WorldSetting } from '@dreamloom/script-core'
import {
  assets,
  characterLookAssets,
  characterLooks,
  characterRelations,
  characters,
  locationRelations,
  locations,
  props,
  worldSettings,
} from '../db/schema.js'
import {
  isLookAssetRole,
  listCharacterLooks,
  readDefaultLook,
  readDefaultLooks,
  syncDefaultLook,
  type CharacterLookDto,
} from '../entities/looks.js'
import { createAssetReaper } from '../storage/reap.js'
import type { EntityChangeKind } from '../realtime/event-bus.js'
import { requireTenant } from '../tenancy.js'

function invalidBody(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: { code: 'INVALID_BODY', message } })
}

// ─── DTO ↔ row mapping ───────────────────────────────────────────────────────

type CharacterRow = typeof characters.$inferSelect

/**
 * Prefer the default look (new write path). Legacy columns stay as a read-only
 * fallback for rows created before the look tables existed.
 */
function characterToDto(row: CharacterRow, look?: CharacterLookDto): Character {
  const references = look?.assets.filter((asset) => asset.role === 'reference') ?? []
  const threeView = look?.assets.find((asset) => asset.role === 'three_view')
  const stylingNote = look ? look.stylingNote : row.stylingNote
  const stylingAssetId = look ? references[0]?.assetId : (row.stylingAssetId ?? undefined)
  const stylingThreeViewAssetId = look
    ? threeView?.assetId
    : (row.stylingThreeViewAssetId ?? undefined)
  return {
    id: row.id as Character['id'],
    name: row.name,
    color: row.color,
    ...(row.avatarAssetId != null ? { avatarAssetId: row.avatarAssetId } : {}),
    ...(stylingNote != null ? { stylingNote } : {}),
    ...(stylingAssetId != null ? { stylingAssetId } : {}),
    ...(stylingThreeViewAssetId != null ? { stylingThreeViewAssetId } : {}),
    ...(row.bio != null ? { bio: row.bio } : {}),
    ...(row.appearance != null ? { appearance: row.appearance } : {}),
    ...(row.age != null ? { age: row.age } : {}),
    ...(row.gender != null ? { gender: row.gender } : {}),
    ...(row.occupation != null ? { occupation: row.occupation } : {}),
    createdAt: row.createdAt,
  }
}

type LocationRow = typeof locations.$inferSelect

function locationToDto(row: LocationRow): Location {
  return {
    id: row.id as Location['id'],
    name: row.name,
    ...(row.description != null ? { description: row.description } : {}),
    ...(row.imageAssetId != null ? { imageAssetId: row.imageAssetId } : {}),
    ...(row.topViewAssetId != null ? { topViewAssetId: row.topViewAssetId } : {}),
    ...(row.multiViewAssetId != null ? { multiViewAssetId: row.multiViewAssetId } : {}),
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

type WorldSettingRow = typeof worldSettings.$inferSelect

function worldSettingToDto(row: WorldSettingRow): WorldSetting {
  return {
    id: row.id as WorldSetting['id'],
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
type LocationRelationRow = typeof locationRelations.$inferInsert

function relationToRow(
  dramaId: string,
  relation: EntityRelation,
  kind: 'character',
): CharacterRelationRow
function relationToRow(
  dramaId: string,
  relation: EntityRelation,
  kind: 'location',
): LocationRelationRow
function relationToRow(
  dramaId: string,
  relation: EntityRelation,
  kind: 'character' | 'location',
): CharacterRelationRow | LocationRelationRow {
  const base = {
    id: relation.id,
    dramaId,
    label: relation.label,
    createdAt: relation.createdAt,
  }
  return kind === 'character'
    ? { ...base, fromCharacterId: relation.fromId, toCharacterId: relation.toId }
    : { ...base, fromLocationId: relation.fromId, toLocationId: relation.toId }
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

// ─── Routes ──────────────────────────────────────────────────────────────────

export function entityRoutes(app: FastifyInstance) {
  const db = app.db
  const reaper = createAssetReaper(db, app.storage)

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
  // /locations/:id so the static `relations` segment can never be shadowed.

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
    await db
      .insert(characterRelations)
      .values({ ...row, id })
      .onConflictDoUpdate({
        target: characterRelations.id,
        set: { ...row, id },
      })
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
  app.put('/api/dramas/:dramaId/characters/:id/looks/:lookId', async (request, reply) => {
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
    publishChanged(request, ['characters'])
    return { look: (await listCharacterLooks(db, dramaId, id)).find((look) => look.id === lookId) ?? null }
  })

  app.delete('/api/dramas/:dramaId/characters/:id/looks/:lookId', async (request, reply) => {
    const { dramaId, id, lookId } = request.params as { dramaId: string; id: string; lookId: string }
    const prior = (await db.select().from(characterLooks).where(and(
      eq(characterLooks.id, lookId), eq(characterLooks.dramaId, dramaId),
      eq(characterLooks.characterId, id),
    )))[0]
    if (!prior) return reply.code(404).send({ error: { code: 'LOOK_NOT_FOUND', message: 'look not found' } })
    const remaining = await db.select({ id: characterLooks.id }).from(characterLooks).where(and(
      eq(characterLooks.characterId, id), eq(characterLooks.dramaId, dramaId)))
    if (remaining.length <= 1) {
      return reply.code(400).send({ error: { code: 'LAST_LOOK', message: 'a character must keep one look' } })
    }
    const oldAssets = await db.select().from(characterLookAssets).where(and(
      eq(characterLookAssets.lookId, lookId), eq(characterLookAssets.dramaId, dramaId)))
    await db.delete(characterLookAssets).where(and(
      eq(characterLookAssets.lookId, lookId), eq(characterLookAssets.dramaId, dramaId)))
    await db.delete(characterLooks).where(and(
      eq(characterLooks.id, lookId), eq(characterLooks.dramaId, dramaId)))
    if (prior.isDefault) {
      const replacement = (await db.select().from(characterLooks).where(and(
        eq(characterLooks.characterId, id), eq(characterLooks.dramaId, dramaId)))
        .orderBy(asc(characterLooks.createdAt)).limit(1))[0]
      if (replacement) {
        await db.update(characterLooks).set({ isDefault: true, updatedAt: Date.now() }).where(and(
          eq(characterLooks.id, replacement.id), eq(characterLooks.dramaId, dramaId)))
      }
    }
    for (const asset of oldAssets) await reaper(asset.assetId)
    publishChanged(request, ['characters'])
    return reply.code(204).send()
  })

  // PUT /api/dramas/:dramaId/characters/:id (upsert, body is full Character)
  app.put('/api/dramas/:dramaId/characters/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const parsed = CharacterSchema.safeParse(request.body)
    if (!parsed.success) return invalidBody(reply, 'invalid character body')
    const c = parsed.data
    // Fetch the pre-existing row first (the upsert below can't tell us what
    // this update is replacing) so we can reap any asset it orphans.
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
    await db
      .insert(characters)
      .values(values)
      .onConflictDoUpdate({
        target: characters.id,
        set: { ...values, updatedAt: Date.now() },
      })
    // 新写入路径只维护默认造型;人物上的 styling* 旧字段保持只读兼容。
    await syncDefaultLook(db, {
      dramaId,
      characterId: id,
      stylingNote: c.stylingNote ?? null,
      stylingAssetId: c.stylingAssetId ?? null,
      stylingThreeViewAssetId: c.stylingThreeViewAssetId ?? null,
      createdAt: c.createdAt,
    })
    // Reap is a no-op when the row still references the same asset (or when
    // the id was never uploaded). New entities have no prior row.
    if (prior) {
      await reaper(prior.avatarAssetId)
      await reaper(prior.stylingAssetId)
      await reaper(prior.stylingThreeViewAssetId)
      for (const asset of priorLook?.assets ?? []) await reaper(asset.assetId)
    }
    publishChanged(request, ['characters'])
    return reply.code(204).send()
  })

  // DELETE /api/dramas/:dramaId/characters/:id
  app.delete('/api/dramas/:dramaId/characters/:id', async (request, reply) => {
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
      await reaper(prior.avatarAssetId)
      await reaper(prior.stylingAssetId)
      await reaper(prior.stylingThreeViewAssetId)
      for (const assetId of lookAssetIds) await reaper(assetId)
    }
    publishChanged(request, ['characters'])
    return reply.code(204).send()
  })

  // GET /api/dramas/:dramaId/locations/relations
  app.get('/api/dramas/:dramaId/locations/relations', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const rows = await db
      .select({
        id: locationRelations.id,
        fromId: locationRelations.fromLocationId,
        toId: locationRelations.toLocationId,
        label: locationRelations.label,
        createdAt: locationRelations.createdAt,
      })
      .from(locationRelations)
      .where(eq(locationRelations.dramaId, dramaId))
      .orderBy(asc(locationRelations.createdAt))
    return { relations: rows.map(relationToDto) }
  })

  // PUT /api/dramas/:dramaId/locations/relations/:id (upsert)
  app.put('/api/dramas/:dramaId/locations/relations/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    if (!isEntityRelationDto(request.body)) return invalidBody(reply, 'invalid relation body')
    const row = relationToRow(dramaId, request.body, 'location')
    await db
      .insert(locationRelations)
      .values({ ...row, id })
      .onConflictDoUpdate({
        target: locationRelations.id,
        set: { ...row, id },
      })
    publishChanged(request, ['locationRelations'])
    return reply.code(204).send()
  })

  // DELETE /api/dramas/:dramaId/locations/relations/:id
  app.delete('/api/dramas/:dramaId/locations/relations/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    await db
      .delete(locationRelations)
      .where(and(eq(locationRelations.dramaId, dramaId), eq(locationRelations.id, id)))
    publishChanged(request, ['locationRelations'])
    return reply.code(204).send()
  })

  // GET /api/dramas/:dramaId/locations
  app.get('/api/dramas/:dramaId/locations', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const rows = await db
      .select()
      .from(locations)
      .where(eq(locations.dramaId, dramaId))
      .orderBy(asc(locations.createdAt))
    return { locations: rows.map(locationToDto) }
  })

  // PUT /api/dramas/:dramaId/locations/:id (upsert, body is full Location)
  app.put('/api/dramas/:dramaId/locations/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const parsed = LocationSchema.safeParse(request.body)
    if (!parsed.success) return invalidBody(reply, 'invalid location body')
    const l = parsed.data
    const prior = (
      await db
        .select()
        .from(locations)
        .where(and(eq(locations.id, id), eq(locations.dramaId, dramaId)))
    )[0]
    const nextImageAssetId = l.imageAssetId ?? null
    const nextTopViewAssetId = l.topViewAssetId ?? null
    const mainChanged = prior !== undefined && prior.imageAssetId !== nextImageAssetId
    const topReplaced =
      prior?.topViewAssetId != null &&
      nextTopViewAssetId !== null &&
      prior.topViewAssetId !== nextTopViewAssetId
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
    await db
      .insert(locations)
      .values(values)
      .onConflictDoUpdate({
        target: locations.id,
        set: { ...values, updatedAt: Date.now() },
      })
    if (prior) {
      await reaper(prior.imageAssetId)
      await reaper(prior.topViewAssetId)
      await reaper(prior.multiViewAssetId)
    }
    publishChanged(request, ['locations'])
    return reply.code(204).send()
  })

  // DELETE /api/dramas/:dramaId/locations/:id
  app.delete('/api/dramas/:dramaId/locations/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const prior = (
      await db
        .select()
        .from(locations)
        .where(and(eq(locations.id, id), eq(locations.dramaId, dramaId)))
    )[0]
    await db
      .delete(locations)
      .where(and(eq(locations.dramaId, dramaId), eq(locations.id, id)))
    if (prior) {
      await reaper(prior.imageAssetId)
      await reaper(prior.topViewAssetId)
      await reaper(prior.multiViewAssetId)
    }
    publishChanged(request, ['locations'])
    return reply.code(204).send()
  })

  // GET /api/dramas/:dramaId/props
  app.get('/api/dramas/:dramaId/props', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const rows = await db.select().from(props)
      .where(eq(props.dramaId, dramaId)).orderBy(asc(props.createdAt))
    return { props: rows.map(propToDto) }
  })

  // PUT /api/dramas/:dramaId/props/:id (upsert, body is full Prop)
  app.put('/api/dramas/:dramaId/props/:id', async (request, reply) => {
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
    // Fetch the pre-existing row first (the upsert below can't tell us what
    // this update is replacing) so we can reap any asset it orphans.
    const prior = (await db.select().from(props).where(and(eq(props.id, id), eq(props.dramaId, dramaId))))[0]
    const values = { id, dramaId, name: p.name, category: p.category ?? null,
      description: p.description ?? null, imageAssetId: p.imageAssetId ?? null,
      createdAt: p.createdAt, updatedAt: Date.now() }
    // setWhere 与 world-settings 同理:同 id 属于别的 drama 时冲突不生效,
    // 返回空即 404,杜绝跨 drama 主键抢占。
    const written = await db.insert(props).values(values).onConflictDoUpdate({
      target: props.id, set: values, setWhere: eq(props.dramaId, dramaId),
    }).returning({ id: props.id })
    if (written.length === 0) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'prop not found' } })
    if (prior) await reaper(prior.imageAssetId)
    publishChanged(request, ['props'])
    return reply.code(204).send()
  })

  // DELETE /api/dramas/:dramaId/props/:id
  app.delete('/api/dramas/:dramaId/props/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const prior = (await db.select().from(props).where(and(eq(props.id, id), eq(props.dramaId, dramaId))))[0]
    await db.delete(props).where(and(eq(props.dramaId, dramaId), eq(props.id, id)))
    if (prior) await reaper(prior.imageAssetId)
    publishChanged(request, ['props'])
    return reply.code(204).send()
  })

  app.get('/api/dramas/:dramaId/world-settings', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const rows = await db.select().from(worldSettings)
      .where(eq(worldSettings.dramaId, dramaId))
      .orderBy(asc(worldSettings.sortOrder), asc(worldSettings.createdAt), asc(worldSettings.id))
    return { worldSettings: rows.map(worldSettingToDto) }
  })

  app.put('/api/dramas/:dramaId/world-settings/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const parsed = WorldSettingSchema.safeParse(request.body)
    if (!parsed.success) return invalidBody(reply, 'invalid world setting body')
    const setting = parsed.data
    const values = { ...setting, id, dramaId, updatedAt: Date.now() }
    const written = await db.insert(worldSettings).values(values).onConflictDoUpdate({
      target: worldSettings.id,
      set: { ...setting, id, updatedAt: values.updatedAt },
      setWhere: eq(worldSettings.dramaId, dramaId),
    }).returning({ id: worldSettings.id })
    if (written.length === 0) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'world setting not found' } })
    }
    publishChanged(request, ['worldSettings'])
    return reply.code(204).send()
  })

  app.delete('/api/dramas/:dramaId/world-settings/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    await db.delete(worldSettings).where(and(
      eq(worldSettings.dramaId, dramaId),
      eq(worldSettings.id, id),
    ))
    publishChanged(request, ['worldSettings'])
    return reply.code(204).send()
  })
}
