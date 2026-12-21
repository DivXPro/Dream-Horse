import type { FastifyInstance, FastifyReply } from 'fastify'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { and, asc, desc, eq, like, max, notExists, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  BUILT_IN_ART_STYLES, bytesToBase64, createDramaSession, createInitialDramaSession, DEFAULT_INTERACTIVE_ASPECT_RATIO, DramaMediumSchema,
  DramaSnapshotInvalidError, findArtStyle, InteractiveAspectRatioSchema, isCanvasWorkspaceId, isDramaPrimaryLanguage, snapshotRowFromSession,
} from '@dreamloom/script-core'
import type { DramaMedium, InteractiveAspectRatio } from '@dreamloom/script-core'
import { listDramaArtStyles } from '../art-styles.js'
import { writeDbBatch } from '../db/index.js'
import {
  agentAttachments,
  agentSessions,
  assets,
  characterRelations,
  characters,
  imageGenJobs,
  localPreferences,
  setRelations,
  sets,
  filmBeats,
  filmBlueprints,
  productionPositions,
  props,
  providerSettings,
  scene3dBlobGrants,
  scene3dBlobRefs,
  scene3dBlobs,
  scene3dCloneGroups,
  scene3dLibraryEntries,
  scene3dSceneLibraryEntries,
  scene3dScenes,
  scene3dWriteOperations,
  scriptEditBatch,
  scriptEditEvent,
  seriesEpisodeOutlines,
  videoGenJobs,
  videoProviderResources,
  dramaSnapshot,
  dramaUpdates,
  dramaMembers,
  dramas,
  worldbuildingSettings,
} from '../db/schema.js'
import { productionPositionRoute, registerDrama, requirePrincipal, requireTenant } from '../tenancy.js'
import { readDramaSession, readDramaSnapshot, readDramaUpdates, sequenceDramaUpdates, withDramaScriptLock } from '../storage/script.js'

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

// Local DTO types — plain JSON shapes, no coupling to script-core for these.
type SnapshotDto = {
  dramaId: string
  snapshotBytes: string // base64
  frontier: string
  version: string // base64
  createdAt: number
}

function badRequest(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: { code: 'BAD_REQUEST', message } })
}

function notFound(reply: FastifyReply, message: string) {
  return reply.code(404).send({ error: { code: 'NOT_FOUND', message } })
}

function isSnapshotDto(body: unknown): body is SnapshotDto {
  if (typeof body !== 'object' || body === null) return false
  const b = body as Record<string, unknown>
  return (
    typeof b.dramaId === 'string' &&
    typeof b.snapshotBytes === 'string' &&
    typeof b.frontier === 'string' &&
    typeof b.version === 'string' &&
    typeof b.createdAt === 'number'
  )
}

function parseUpdatesBody(body: unknown): { bytes: string; createdAt: number }[] | null {
  if (typeof body !== 'object' || body === null) return null
  const updates = (body as Record<string, unknown>).updates
  if (!Array.isArray(updates)) return null
  for (const u of updates) {
    if (typeof u !== 'object' || u === null) return null
    const r = u as Record<string, unknown>
    if (typeof r.bytes !== 'string' || typeof r.createdAt !== 'number') return null
  }
  return updates as { bytes: string; createdAt: number }[]
}

const positionId = z.string().min(1).max(255)
const productionPositionBody = z.object({
  episodeId: positionId,
  sceneId: positionId,
  rollId: positionId.nullable(),
})
const createDramaStyle = z.object({
  artStyle: z.string().trim().max(100).optional(),
  initialEpisodeTitle: z.string().trim().min(1).max(120).optional(),
})

const canvasInput = z.object({ name: z.string().trim().min(1).max(120) })
const canvasSummary = { id: dramas.id, name: dramas.name, createdAt: dramas.createdAt }

const dramaSummary = {
  id: dramas.id,
  name: dramas.name,
  medium: dramas.medium,
  primaryLanguage: dramas.primaryLanguage,
  createdAt: dramas.createdAt,
}

function initialSnapshotFor(
  drama: { id: string; medium: DramaMedium; name: string },
  { artStyle, initialEpisodeTitle, aspectRatio, interactiveMode = 'graph' }: {
    artStyle: string | undefined
    initialEpisodeTitle: string | undefined
    aspectRatio?: InteractiveAspectRatio | undefined
    interactiveMode?: 'graph' | 'legacy'
  },
) {
  const { id: dramaId, medium, name } = drama
  const title = medium === 'interactive' ? name : initialEpisodeTitle ?? 'Episode 1'
  return encodeSnapshot(createInitialDramaSession({ dramaId, medium, title, artStyle, aspectRatio, interactiveMode }))
}

function encodeSnapshot(session: ReturnType<typeof createDramaSession>) {
  const snapshot = snapshotRowFromSession(session)
  return {
    snapshotBytes: bytesToBase64(snapshot.snapshotBytes),
    frontier: snapshot.frontier,
    version: bytesToBase64(snapshot.version),
    createdAt: snapshot.createdAt,
  }
}

export function dramaRoutes(app: FastifyInstance) {
  const db = app.db

  async function styleSummary(dramaId: string, artStyle: string) {
    const style = findArtStyle(await listDramaArtStyles(db, dramaId), artStyle)
    const seed = findArtStyle(BUILT_IN_ART_STYLES, artStyle)
    return style && style.name !== seed?.name
      ? { artStyle, artStyleName: style.name }
      : { artStyle }
  }

  async function withDefaultStyle(summary: Pick<typeof dramas.$inferSelect, keyof typeof dramaSummary>) {
    try {
      const { artStyle } = (await readDramaSession(db, summary.id)).getProductionSettings()
      return artStyle ? { ...summary, ...await styleSummary(summary.id, artStyle) } : summary
    } catch (error) {
      if (error instanceof DramaSnapshotInvalidError) return summary
      throw error
    }
  }

  async function registerCanvas(id: string, name: string, userId: string) {
    const createdAt = Date.now()
    const snapshot = encodeSnapshot(createDramaSession({ dramaId: id, episodes: {} }))
    await registerDrama(db, id, name, userId, 'series', null, createdAt, snapshot)
    return { id, name, createdAt }
  }

  app.get('/api/canvas', async (request) => {
    const { userId } = requirePrincipal(request)
    const rows = await db.select(canvasSummary).from(dramas)
      .innerJoin(dramaMembers, eq(dramas.id, dramaMembers.dramaId))
      .where(and(eq(dramaMembers.userId, userId), like(dramas.id, 'canvas-%')))
      .orderBy(desc(dramas.createdAt), asc(dramas.id))
    return { canvases: rows.filter(({ id }) => isCanvasWorkspaceId(id)) }
  })

  app.post('/api/canvas', async (request, reply) => {
    const input = canvasInput.safeParse(request.body)
    if (!input.success) return badRequest(reply, 'name must be between 1 and 120 characters')
    const canvas = await registerCanvas(`canvas-${randomBytes(32).toString('hex')}`, input.data.name, requirePrincipal(request).userId)
    return reply.code(201).send(canvas)
  })

  app.post('/api/canvas/workspace', async (request) => {
    const { userId } = requirePrincipal(request)
    const dramaId = `canvas-${createHash('sha256').update(userId).digest('hex')}`
    await registerCanvas(dramaId, 'Canvas', userId)
    return { dramaId }
  })

  // GET /api/dramas: list the current user's drama catalog.
  app.get('/api/dramas', async (request) => {
    const principal = requirePrincipal(request)
    const rows = await db
      .select(dramaSummary)
      .from(dramas)
      .innerJoin(dramaMembers, eq(dramas.id, dramaMembers.dramaId))
      .where(eq(dramaMembers.userId, principal.userId))
      .orderBy(desc(dramas.createdAt))
    return { dramas: await Promise.all(rows.filter(({ id }) => !isCanvasWorkspaceId(id)).map(withDefaultStyle)) }
  })

  app.get('/api/dramas/:dramaId', async (request, reply) => {
    const { dramaId } = requireTenant(request)
    const row = (
      await db
        .select(dramaSummary)
        .from(dramas)
        .where(eq(dramas.id, dramaId))
        .limit(1)
    )[0]
    if (!row) return notFound(reply, 'drama not found')
    return withDefaultStyle(row)
  })

  // POST /api/dramas: create a script drama without fixture data.
  app.post('/api/dramas', async (request, reply) => {
    const body = request.body
    if (typeof body !== 'object' || body === null || !('name' in body)) {
      return badRequest(reply, 'name is required')
    }
    const name = (body as { name: unknown }).name
    if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 120) {
      return badRequest(reply, 'name must be between 1 and 120 characters')
    }
    const rawMedium = (body as { medium?: unknown }).medium
    const parsedMedium = DramaMediumSchema.default('series').safeParse(rawMedium)
    if (!parsedMedium.success) {
      return badRequest(reply, 'medium must be film, series, or interactive')
    }
    const medium = parsedMedium.data
    const rawLanguage = (body as { primaryLanguage?: unknown }).primaryLanguage
    if (rawLanguage !== undefined && !isDramaPrimaryLanguage(rawLanguage)) {
      return badRequest(reply, 'unsupported drama primary language')
    }
    const style = createDramaStyle.safeParse(body)
    if (!style.success) return badRequest(reply, 'invalid default art style or initial episode title')
    const { artStyle, initialEpisodeTitle } = style.data
    const aspectRatio = InteractiveAspectRatioSchema.optional().safeParse((body as { aspectRatio?: unknown }).aspectRatio)
    if (!aspectRatio.success || (aspectRatio.data !== undefined && medium !== 'interactive')) {
      return badRequest(reply, 'aspectRatio must be 16:9 or 9:16 and applies to interactive films')
    }
    const primaryLanguage = rawLanguage ?? null
    const drama = { id: randomUUID(), name: name.trim(), medium, primaryLanguage, createdAt: Date.now() }
    const initialSnapshot = artStyle || medium === 'interactive'
      ? initialSnapshotFor(drama, {
        artStyle, initialEpisodeTitle,
        aspectRatio: medium === 'interactive' ? aspectRatio.data ?? DEFAULT_INTERACTIVE_ASPECT_RATIO : undefined,
      })
      : undefined
    await registerDrama(
      db, drama.id, drama.name, requirePrincipal(request).userId, medium, primaryLanguage, drama.createdAt, initialSnapshot,
    )
    return reply.code(201).send(artStyle ? { ...drama, ...await styleSummary(drama.id, artStyle) } : drama)
  })

  app.patch('/api/dramas/:dramaId', async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    const body = request.body
    if (typeof body !== 'object' || body === null) {
      return badRequest(reply, 'name, primaryLanguage or artStyle is required')
    }
    const style = createDramaStyle.safeParse(body)
    if (!style.success) return badRequest(reply, 'invalid default art style or initial episode title')
    const { artStyle, initialEpisodeTitle } = style.data
    const { name, primaryLanguage } = body as { name?: unknown; primaryLanguage?: unknown }
    if (name === undefined && primaryLanguage === undefined && artStyle === undefined) {
      return badRequest(reply, 'name, primaryLanguage or artStyle is required')
    }
    const trimmedName = typeof name === 'string' ? name.trim() : ''
    if (name !== undefined && (trimmedName.length === 0 || trimmedName.length > 120)) {
      return badRequest(reply, 'name must be between 1 and 120 characters')
    }
    if (primaryLanguage !== undefined && !isDramaPrimaryLanguage(primaryLanguage)) {
      return badRequest(reply, 'unsupported drama primary language')
    }
    const details = { name: name === undefined ? undefined : trimmedName, primaryLanguage }
    if (artStyle !== undefined) {
      return withDramaScriptLock(dramaId, async () => {
        const lookup = db.select(dramaSummary).from(dramas).where(eq(dramas.id, dramaId)).limit(1)
        const [drama] = await lookup
        if (!drama) return notFound(reply, 'drama not found')
        let recovery: Uint8Array | undefined
        const session = await readDramaSession(db, dramaId, (bytes) => { recovery = bytes })
        const settings = session.getProductionSettings()
        const styleChanged = (settings.artStyle ?? '') !== artStyle
        const styleFields = artStyle ? await styleSummary(dramaId, artStyle) : {}
        const writes: Parameters<typeof writeDbBatch>[2] = name === undefined && primaryLanguage === undefined
          ? []
          : [db.update(dramas).set(details).where(eq(dramas.id, dramaId))]

        if (styleChanged) {
          if (session.getEpisodeIds().length === 0 &&
              !await readDramaSnapshot(db, dramaId) && (await readDramaUpdates(db, dramaId)).length === 0) {
            writes.push(db.insert(dramaSnapshot).values({
              dramaId,
              ...initialSnapshotFor(drama, { artStyle, initialEpisodeTitle, interactiveMode: 'legacy' }),
            }))
          } else {
            const version = session.getVersionBytes()
            if (artStyle) settings.artStyle = artStyle
            else delete settings.artStyle
            session.setProductionSettings(settings)
            const update = session.exportUpdateFrom(version)
            const createdAt = Date.now()
            const rows = await sequenceDramaUpdates(db, dramaId, (recovery ? [recovery, update] : [update])
              .map((bytes) => ({ bytes: bytesToBase64(bytes), createdAt })))
            writes.push(db.insert(dramaUpdates).values(rows))
          }
        }
        if (writes.length && !await writeDbBatch(db, lookup, writes)) return notFound(reply, 'drama not found')
        if (styleChanged) app.events.publish({ type: 'entities.changed', dramaId, kinds: ['script'], sourceUserId: userId })
        return {
          ...drama,
          name: details.name ?? drama.name,
          primaryLanguage: details.primaryLanguage ?? drama.primaryLanguage,
          ...styleFields,
        }
      })
    }
    const rows = await db
      .update(dramas)
      .set(details)
      .where(eq(dramas.id, dramaId))
      .returning(dramaSummary)
    if (!rows[0]) return notFound(reply, 'drama not found')
    return withDefaultStyle(rows[0])
  })

  // DELETE /api/dramas/:dramaId: permanently delete a script and every
  // drama-scoped row. The drama row goes last so a mid-way failure
  // leaves the script reachable in the catalog for a retry. Object storage is
  // cleaned best-effort after the rows are gone (a leftover blob is unreachable
  // because every read keys off a row).
  app.delete('/api/dramas/:dramaId', async (request, reply) => {
    const { dramaId } = requireTenant(request)
    if (isCanvasWorkspaceId(dramaId)) return notFound(reply, 'drama not found')
    const existing = await db
      .select({ id: dramas.id })
      .from(dramas)
      .where(eq(dramas.id, dramaId))
    if (existing.length === 0) return notFound(reply, 'drama not found')

    // Collect object keys before their rows are deleted/cascaded.
    const [assetRows, attachmentRows] = await Promise.all([
      db.select({ id: assets.id }).from(assets).where(eq(assets.dramaId, dramaId)),
      db
        .select({ storageKey: agentAttachments.storageKey })
        .from(agentAttachments)
        .where(eq(agentAttachments.dramaId, dramaId)),
    ])

    // 3D stage joins first: scene/library-entry links reference scenes, entries
    // and write operations; blob refs reference blobs and write operations.
    await db.delete(scene3dSceneLibraryEntries).where(eq(scene3dSceneLibraryEntries.dramaId, dramaId))
    await db.delete(scene3dBlobRefs).where(eq(scene3dBlobRefs.dramaId, dramaId))
    await db.delete(scene3dBlobGrants).where(eq(scene3dBlobGrants.dramaId, dramaId))
    await db.delete(scene3dScenes).where(eq(scene3dScenes.dramaId, dramaId))
    await db.delete(scene3dLibraryEntries).where(eq(scene3dLibraryEntries.dramaId, dramaId))
    await db.delete(scene3dWriteOperations).where(eq(scene3dWriteOperations.dramaId, dramaId))
    // Blobs are content-addressed and global library clones may still reference
    // this drama's uploads, so only reap blobs with no remaining refs.
    const removedBlobs = await db
      .delete(scene3dBlobs)
      .where(and(
        eq(scene3dBlobs.dramaId, dramaId),
        notExists(
          db.select().from(scene3dBlobRefs).where(eq(scene3dBlobRefs.blobId, scene3dBlobs.id)),
        ),
      ))
      .returning({ storageKey: scene3dBlobs.storageKey })
    await db.delete(scene3dCloneGroups).where(eq(scene3dCloneGroups.dramaId, dramaId))

    // Agent sessions own messages, attachments and quota reservations via FK
    // cascade, so deleting the session rows clears those children too.
    await db.delete(agentSessions).where(eq(agentSessions.dramaId, dramaId))
    await db.delete(assets).where(eq(assets.dramaId, dramaId))
    await db.delete(videoGenJobs).where(eq(videoGenJobs.dramaId, dramaId))
    await db.delete(videoProviderResources).where(eq(videoProviderResources.dramaId, dramaId))
    await db.delete(imageGenJobs).where(eq(imageGenJobs.dramaId, dramaId))
    await db.delete(providerSettings).where(eq(providerSettings.dramaId, dramaId))

    await db.delete(characterRelations).where(eq(characterRelations.dramaId, dramaId))
    await db.delete(setRelations).where(eq(setRelations.dramaId, dramaId))
    await db.delete(characters).where(eq(characters.dramaId, dramaId))
    await db.delete(sets).where(eq(sets.dramaId, dramaId))
    await db.delete(props).where(eq(props.dramaId, dramaId))
    await db.delete(worldbuildingSettings).where(eq(worldbuildingSettings.dramaId, dramaId))
    await db.delete(filmBeats).where(eq(filmBeats.dramaId, dramaId))
    await db.delete(filmBlueprints).where(eq(filmBlueprints.dramaId, dramaId))
    await db.delete(seriesEpisodeOutlines).where(eq(seriesEpisodeOutlines.dramaId, dramaId))

    // Script edit history: events are batch children (FK cascade), but delete
    // them explicitly first so no orphan event outlives its batch.
    await db.delete(scriptEditEvent).where(eq(scriptEditEvent.dramaId, dramaId))
    await db.delete(scriptEditBatch).where(eq(scriptEditBatch.dramaId, dramaId))

    await db.delete(dramaUpdates).where(eq(dramaUpdates.dramaId, dramaId))
    await db.delete(dramaSnapshot).where(eq(dramaSnapshot.dramaId, dramaId))
    await db.delete(localPreferences).where(eq(localPreferences.dramaId, dramaId))
    await db.delete(dramas).where(eq(dramas.id, dramaId))
    await db.delete(dramaMembers).where(eq(dramaMembers.dramaId, dramaId))

    for (const key of [
      ...attachmentRows.map((row) => row.storageKey),
      ...removedBlobs.map((row) => row.storageKey),
    ]) {
      if (!key) continue
      try {
        await app.storage.delete(key)
      } catch {
        // Leftover blob is unreachable via the API; keep the deletion successful.
      }
    }
    for (const row of assetRows) {
      try {
        await app.storage.delete(row.id)
      } catch {
        // Same best-effort cleanup contract as the asset reaper.
      }
    }

    return reply.code(204).send()
  })

  // GET /api/dramas/:dramaId/snapshot
  app.get('/api/dramas/:dramaId/snapshot', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    const row = await readDramaSnapshot(db, dramaId)
    if (!row) return notFound(reply, 'snapshot not found')
    const dto: SnapshotDto = {
      dramaId: row.dramaId,
      snapshotBytes: row.snapshotBytes,
      frontier: row.frontier,
      version: row.version,
      createdAt: row.createdAt,
    }
    return dto
  })

  // PUT /api/dramas/:dramaId/snapshot
  app.put('/api/dramas/:dramaId/snapshot', async (request, reply) => {
    const { dramaId } = requireTenant(request)
    const body = request.body
    if (!isSnapshotDto(body)) return badRequest(reply, 'invalid snapshot body')
    return withDramaScriptLock(dramaId, async () => {
      if (request.headers['if-none-match'] === '*') {
        const [created] = await db.insert(dramaSnapshot).values({
          dramaId,
          snapshotBytes: body.snapshotBytes,
          frontier: body.frontier,
          version: body.version,
          createdAt: body.createdAt,
        }).onConflictDoNothing({ target: dramaSnapshot.dramaId }).returning({ dramaId: dramaSnapshot.dramaId })
        return reply.code(created ? 204 : 412).send()
      }
      await db
        .insert(dramaSnapshot)
        .values({
          dramaId,
          snapshotBytes: body.snapshotBytes,
          frontier: body.frontier,
          version: body.version,
          createdAt: body.createdAt,
        })
        .onConflictDoUpdate({
          target: dramaSnapshot.dramaId,
          set: {
            snapshotBytes: body.snapshotBytes,
            frontier: body.frontier,
            version: body.version,
            createdAt: body.createdAt,
          },
        })
      return reply.code(204).send()
    })
  })

  // GET /api/dramas/:dramaId/updates?since=<seq>
  app.get('/api/dramas/:dramaId/updates', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    const { since } = request.query as { since?: string }
    const sinceSeq = since === undefined ? undefined : Number(since)
    if (sinceSeq !== undefined && !Number.isInteger(sinceSeq)) return badRequest(reply, 'invalid since parameter')
    return { updates: await readDramaUpdates(db, dramaId, sinceSeq) }
  })

  // POST /api/dramas/:dramaId/updates
  app.post('/api/dramas/:dramaId/updates', async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    const updates = parseUpdatesBody(request.body)
    if (!updates) return badRequest(reply, 'invalid updates body')
    if (updates.length === 0) return { sequences: [] }
    return withDramaScriptLock(dramaId, async () => {
      const rows = await sequenceDramaUpdates(db, dramaId, updates)
      await db.insert(dramaUpdates).values(rows)
      app.events.publish({ type: 'entities.changed', dramaId, kinds: ['script'], sourceUserId: userId })
      return { sequences: rows.map(({ sequence }) => sequence) }
    })
  })

  // GET /api/dramas/:dramaId/updates/meta
  app.get('/api/dramas/:dramaId/updates/meta', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const row = (
      await db
        .select({
          count: sql<number>`count(*)`,
          bytes: sql<number>`coalesce(sum(length(${dramaUpdates.bytes}) * 3 / 4 - (CASE WHEN substr(${dramaUpdates.bytes}, -2) = '==' THEN 2 WHEN substr(${dramaUpdates.bytes}, -1) = '=' THEN 1 ELSE 0 END)), 0)`,
          maxSequence: sql<number>`coalesce(${max(dramaUpdates.sequence)}, 0)`,
        })
        .from(dramaUpdates)
        .where(eq(dramaUpdates.dramaId, dramaId))
    )[0]
    return {
      count: row?.count ?? 0,
      bytes: Math.floor(row?.bytes ?? 0),
      maxSequence: row?.maxSequence ?? 0,
    }
  })

  // DELETE /api/dramas/:dramaId/updates
  app.delete('/api/dramas/:dramaId/updates', async (request, reply) => {
    const { dramaId } = requireTenant(request)
    return withDramaScriptLock(dramaId, async () => {
      await db.delete(dramaUpdates).where(eq(dramaUpdates.dramaId, dramaId))
      return reply.code(204).send()
    })
  })

  app.get(productionPositionRoute, async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    const [position] = await db.select({
      episodeId: productionPositions.episodeId,
      sceneId: productionPositions.sceneId,
      rollId: productionPositions.rollId,
    }).from(productionPositions).where(and(
      eq(productionPositions.dramaId, dramaId),
      eq(productionPositions.userId, userId),
    ))
    return reply.header('cache-control', 'no-store').send({ position: position ?? null })
  })

  app.put(productionPositionRoute, async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    const parsed = productionPositionBody.safeParse(request.body)
    if (!parsed.success) return badRequest(reply, 'invalid production position')
    const position = parsed.data
    await db.insert(productionPositions).values({ dramaId, userId, ...position }).onConflictDoUpdate({
      target: [productionPositions.dramaId, productionPositions.userId],
      set: position,
    })
    return reply.code(204).send()
  })

  // GET /api/dramas/:dramaId/preferences?prefix=<p>
  app.get('/api/dramas/:dramaId/preferences', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const { prefix } = request.query as { prefix?: string }
    const conditions = [eq(localPreferences.dramaId, dramaId)]
    if (prefix !== undefined) {
      conditions.push(
        sql`${localPreferences.key} LIKE ${`${escapeLikePattern(prefix)}%`} ESCAPE '\\'`,
      )
    }
    const rows = await db
      .select({ key: localPreferences.key, value: localPreferences.value })
      .from(localPreferences)
      .where(and(...conditions))
      .orderBy(asc(localPreferences.key))
    return { preferences: rows }
  })

  // GET /api/dramas/:dramaId/preferences/:key
  app.get('/api/dramas/:dramaId/preferences/:key', async (request, reply) => {
    const { dramaId, key } = request.params as { dramaId: string; key: string }
    const row = (
      await db
        .select()
        .from(localPreferences)
        .where(and(eq(localPreferences.dramaId, dramaId), eq(localPreferences.key, key)))
    )[0]
    if (!row) return notFound(reply, 'preference not found')
    return { value: row.value }
  })

  // PUT /api/dramas/:dramaId/preferences/:key
  app.put('/api/dramas/:dramaId/preferences/:key', async (request, reply) => {
    const { dramaId, key } = request.params as { dramaId: string; key: string }
    const body = request.body
    if (typeof body !== 'object' || body === null || !('value' in body)) {
      return badRequest(reply, 'invalid preference body')
    }
    const { value } = body as { value: unknown }
    await db
      .insert(localPreferences)
      .values({ dramaId, key, value })
      .onConflictDoUpdate({
        target: [localPreferences.dramaId, localPreferences.key],
        set: { value },
      })
    return reply.code(204).send()
  })

  // DELETE /api/dramas/:dramaId/preferences/:key
  app.delete('/api/dramas/:dramaId/preferences/:key', async (request, reply) => {
    const { dramaId, key } = request.params as { dramaId: string; key: string }
    await db
      .delete(localPreferences)
      .where(and(eq(localPreferences.dramaId, dramaId), eq(localPreferences.key, key)))
    return reply.code(204).send()
  })
}
