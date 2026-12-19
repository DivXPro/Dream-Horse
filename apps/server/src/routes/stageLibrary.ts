import type { FastifyInstance, FastifyReply } from 'fastify'
import { createHash } from 'node:crypto'
import { and, asc, eq, exists, notExists, or } from 'drizzle-orm'
import { createId } from '@dreamloom/script-core'
import type { StageBlobRef, StageLibraryEntry } from '@dreamloom/script-core'
import {
  localPreferences,
  scene3dAuthorities,
  scene3dBlobRefs,
  scene3dBlobs,
  scene3dLibraryEntries,
  scene3dSceneLibraryEntries,
  scene3dScenes,
  scene3dWriteOperations,
} from '../db/schema.js'
import { LOCAL_USER_ID } from '../identity.js'
import { requireTenant } from '../tenancy.js'
import {
  cancelStageUpload,
  completeStageUpload,
  createStageUpload,
  maxStageUploadChunkBytes,
  putStageUploadChunk,
  stageUploadStatus,
  StageUploadError,
} from '../stage/blobUploads.js'
import {
  listAuthoritativeStageBlobIds,
  listVisibleStageBlobIds,
  reapStageBlobs,
  reconcileStageReferenceCaches,
  stageCloneVisible,
  storeStageBlob,
} from '../stage/blobs.js'
import { importStageLibraryEntry, publishStageLibraryEntry } from '../stage/publishing.js'
import { entryStagePack, stagePackKey, stagePackMetadata, type StagePackRegistry } from '../stage/packs.js'

const RIG_ALIASES_KEY = 'stage.rigAliases'
const BLOB_ROLES = new Set(['model', 'animation', 'thumbnail', 'texture'])
const ENTRY_KINDS = new Set(['model', 'pose', 'animation'])

function badRequest(reply: FastifyReply, message: string, code = 'BAD_REQUEST') {
  return reply.code(400).send({ error: { code, message } })
}

function notFound(reply: FastifyReply, message: string) {
  return reply.code(404).send({ error: { code: 'NOT_FOUND', message } })
}

function conflict(reply: FastifyReply, code: string, message: string) {
  return reply.code(409).send({ error: { code, message } })
}

function parseEntryBody(body: unknown, entryId: string) {
  if (typeof body !== 'object' || body === null || !('entry' in body) || !('blobRefs' in body)) {
    return null
  }
  const { entry, blobRefs } = body as { entry: unknown; blobRefs: unknown }
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null
  const candidate = entry as Record<string, unknown>
  if (
    candidate.id !== entryId
    || typeof candidate.name !== 'string'
    || typeof candidate.kind !== 'string'
    || !ENTRY_KINDS.has(candidate.kind)
    || !Array.isArray(blobRefs)
  ) return null
  const refs = blobRefs as unknown[]
  if (!refs.every((ref) => {
    if (typeof ref !== 'object' || ref === null) return false
    const { blobId, role } = ref as Record<string, unknown>
    return typeof blobId === 'string' && typeof role === 'string' && BLOB_ROLES.has(role)
  })) return null
  return { entry: entry as StageLibraryEntry, blobRefs: refs as StageBlobRef[] }
}

function parseRigAlias(body: unknown, rig: string) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  if ((body as Record<string, unknown>).rig !== rig) return null
  return body as Record<string, unknown>
}

function publishingError(
  reply: FastifyReply,
  result: { code: 'NOT_FOUND' | 'INVALID_SOURCE' | 'STAGE_DEPENDENCY_MISSING'; missing?: string[] },
) {
  if (result.code === 'NOT_FOUND') return notFound(reply, 'source library entry not found')
  if (result.code === 'INVALID_SOURCE') {
    return conflict(reply, 'STAGE_INVALID_SOURCE', 'library entry has the wrong scope or source')
  }
  return reply.code(422).send({
    error: {
      code: result.code,
      message: 'library entry dependencies are missing',
      missing: result.missing ?? [],
    },
  })
}

export function stageLibraryRoutes(app: FastifyInstance, { registry }: { registry: StagePackRegistry }) {
  const db = app.db
  const storage = app.storage
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body)
  })

  function uploadOwner(request: Parameters<typeof requireTenant>[0]) {
    const tenant = requireTenant(request)
    return { dramaId: tenant.dramaId, userId: tenant.userId }
  }

  function uploadError(reply: FastifyReply, error: unknown) {
    if (!(error instanceof StageUploadError)) throw error
    return reply.code(error.statusCode).send({
      error: { code: error.code, message: error.message, ...(error.details ?? {}) },
    })
  }

  app.post('/api/dramas/:dramaId/stage-library/uploads', { bodyLimit: 16 * 1024 }, async (request, reply) => {
    const body = request.body
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return badRequest(reply, 'upload manifest must be an object', 'INVALID_UPLOAD')
    }
    const { sizeBytes, sha256, mimeType, chunkSize } = body as Record<string, unknown>
    if (
      typeof sizeBytes !== 'number' ||
      typeof sha256 !== 'string' ||
      typeof mimeType !== 'string' ||
      (chunkSize !== undefined && typeof chunkSize !== 'number')
    ) {
      return badRequest(reply, 'upload manifest is incomplete', 'INVALID_UPLOAD')
    }
    try {
      return reply.code(201).send(await createStageUpload(
        { storage },
        {
          ...uploadOwner(request),
          sizeBytes,
          sha256,
          mimeType,
          ...(chunkSize !== undefined ? { chunkSize } : {}),
        },
      ))
    } catch (error) {
      return uploadError(reply, error)
    }
  })

  app.get('/api/dramas/:dramaId/stage-library/uploads/:uploadId', async (request, reply) => {
    const { uploadId } = request.params as { uploadId: string }
    try {
      reply.header('Cache-Control', 'no-store')
      const verifyChunks = (request.query as { verifyChunks?: string }).verifyChunks === '1'
      return await stageUploadStatus({ storage }, { ...uploadOwner(request), uploadId, verifyChunks })
    } catch (error) {
      return uploadError(reply, error)
    }
  })

  app.put(
    '/api/dramas/:dramaId/stage-library/uploads/:uploadId/chunks/:index',
    { bodyLimit: maxStageUploadChunkBytes + 64 * 1024 },
    async (request, reply) => {
      const { uploadId, index } = request.params as { uploadId: string; index: string }
      if (!Buffer.isBuffer(request.body)) {
        return badRequest(reply, 'chunk body must be a binary buffer', 'INVALID_CHUNK')
      }
      const header = request.headers['x-chunk-sha256']
      const sha256 = Array.isArray(header) ? header[0] : header
      try {
        return await putStageUploadChunk(
          { storage },
          {
            ...uploadOwner(request),
            uploadId,
            index: Number(index),
            data: request.body,
            ...(sha256 !== undefined ? { sha256 } : {}),
          },
        )
      } catch (error) {
        return uploadError(reply, error)
      }
    },
  )

  app.post('/api/dramas/:dramaId/stage-library/uploads/:uploadId/complete', async (request, reply) => {
    const { uploadId } = request.params as { uploadId: string }
    try {
      return await completeStageUpload({ db, storage }, {...uploadOwner(request), uploadId})
    } catch (error) {
      return uploadError(reply, error)
    }
  })

  app.delete('/api/dramas/:dramaId/stage-library/uploads/:uploadId', async (request, reply) => {
    const { uploadId } = request.params as { uploadId: string }
    try {
      await cancelStageUpload({ storage }, {...uploadOwner(request), uploadId})
      return reply.code(204).send()
    } catch (error) {
      return uploadError(reply, error)
    }
  })

  app.post('/api/dramas/:dramaId/stage-library/entries/:entryId/publish', async (request, reply) => {
    const { dramaId, entryId } = request.params as { dramaId: string; entryId: string }
    const result = await publishStageLibraryEntry(db, dramaId, entryId)
    if (!result.ok) return publishingError(reply, result)
    return reply.code(201).send({ entry: result.value.entryJson })
  })

  app.post('/api/dramas/:dramaId/stage-library/import', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    const body = request.body
    const sourceEntryId = typeof body === 'object' && body !== null && 'sourceEntryId' in body
      ? (body as { sourceEntryId: unknown }).sourceEntryId
      : null
    if (typeof sourceEntryId !== 'string' || sourceEntryId.length === 0) {
      return badRequest(reply, 'sourceEntryId is required')
    }
    const result = await importStageLibraryEntry(db, dramaId, sourceEntryId)
    if (!result.ok) return publishingError(reply, result)
    return reply.code(201).send({ entry: result.value.entryJson })
  })

  app.get('/api/dramas/:dramaId/stage-library/entries', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    const { kind, scope } = request.query as { kind?: string; scope?: string }
    if (kind !== undefined && !ENTRY_KINDS.has(kind)) {
      return badRequest(reply, 'kind must be model, pose or animation')
    }
    const conditions = [
      or(
        eq(scene3dLibraryEntries.dramaId, dramaId),
        eq(scene3dLibraryEntries.scope, 'global'),
      ),
      stageCloneVisible(db, scene3dLibraryEntries.cloneGroupId),
    ]
    if (scope === 'drama') {
      conditions.push(eq(scene3dLibraryEntries.scope, 'drama'))
    }
    if (kind !== undefined) {
      conditions.push(eq(scene3dLibraryEntries.kind, kind as 'model' | 'pose' | 'animation'))
    }
    const rows = await db
      .select({ entry: scene3dLibraryEntries.entryJson, groupId: scene3dLibraryEntries.cloneGroupId })
      .from(scene3dLibraryEntries)
      .where(and(...conditions))
      .orderBy(asc(scene3dLibraryEntries.name), asc(scene3dLibraryEntries.id))
    const missingGroups = new Set(rows.filter(({ entry, groupId }) =>
      groupId?.startsWith('stagepack_') && typeof entry === 'object' && entry !== null && !('pack' in entry),
    ).map(({ groupId }) => groupId))
    const metadata = new Map<string, ReturnType<typeof stagePackMetadata>>()
    if (missingGroups.size) {
      const catalog = await registry.catalogForInstalledEntries().catch(() => undefined)
      for (const pack of catalog?.packs ?? []) {
        for (const category of pack.categories) {
          for (const groupId of [
            registry.groupId('global', pack, category),
            registry.groupId(dramaId, pack, category),
          ]) {
            if (missingGroups.has(groupId)) metadata.set(groupId, stagePackMetadata(pack, category, registry.repository))
          }
        }
      }
    }
    const entries = rows.map(({ entry, groupId }) => {
      const pack = groupId && metadata.get(groupId)
      const resolved = pack && typeof entry === 'object' && entry !== null ? { ...entry, pack } : entry
      const stagePack = groupId?.startsWith('stagepack_') ? entryStagePack(resolved) : undefined
      const key = stagePack && `${stagePackKey(stagePack, stagePack.category)}:${stagePack.sha256 ?? ''}`
      return { entry: resolved, groupId, key }
    })
    const groupByCategory = new Map<string, string>()
    for (const { groupId, key } of entries) {
      if (!groupId || !key) continue
      const current = groupByCategory.get(key)
      if (!current || groupId < current) groupByCategory.set(key, groupId)
    }
    return {
      entries: entries.filter(({ groupId, key }) => !key || groupByCategory.get(key) === groupId)
        .map(({ entry }) => entry),
    }
  })

  app.get('/api/dramas/:dramaId/stage-library/entries/:entryId', async (request, reply) => {
    const { dramaId, entryId } = request.params as { dramaId: string; entryId: string }
    let row = (
      await db
        .select({ entry: scene3dLibraryEntries.entryJson })
        .from(scene3dLibraryEntries)
        .where(and(
          eq(scene3dLibraryEntries.id, entryId),
          or(
            eq(scene3dLibraryEntries.dramaId, dramaId),
            eq(scene3dLibraryEntries.scope, 'global'),
          ),
          stageCloneVisible(db, scene3dLibraryEntries.cloneGroupId),
        ))
    )[0]
    if (!row && /^seed-pose-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entryId)) {
      const key = entryId.slice('seed-pose-'.length)
      const sourceId = `entry-${createHash('sha256').update(key).digest('hex').slice(0, 24)}`
      const candidates = await db.select({
        id: scene3dLibraryEntries.id,
        entry: scene3dLibraryEntries.entryJson,
        groupId: scene3dLibraryEntries.cloneGroupId,
      }).from(scene3dLibraryEntries).where(and(
        or(
          eq(scene3dLibraryEntries.dramaId, dramaId),
          eq(scene3dLibraryEntries.scope, 'global'),
        ),
        eq(scene3dLibraryEntries.kind, 'pose'),
        stageCloneVisible(db, scene3dLibraryEntries.cloneGroupId),
      )).orderBy(asc(scene3dLibraryEntries.id))
      const match = candidates.find(({ id, groupId }) =>
        groupId?.startsWith('stagepack_')
        && id === `stageasset_${createHash('sha256').update(`${groupId}:${sourceId}`).digest('hex')}`,
      )
      if (match && typeof match.entry === 'object' && match.entry !== null) {
        row = { entry: { ...match.entry, id: entryId, canonicalId: match.id } }
      }
    }
    if (!row) return notFound(reply, 'library entry not found')
    return row
  })

  app.put('/api/dramas/:dramaId/stage-library/entries/:entryId', async (request, reply) => {
    const { dramaId, entryId } = request.params as { dramaId: string; entryId: string }
    const parsed = parseEntryBody(request.body, entryId)
    if (!parsed) return badRequest(reply, 'entry and blobRefs are invalid')
    const existing = (
      await db.select().from(scene3dLibraryEntries).where(and(
        eq(scene3dLibraryEntries.id, entryId),
        stageCloneVisible(db, scene3dLibraryEntries.cloneGroupId),
      ))
    )[0]
    if (!existing) {
      const hidden = await db.select({ id: scene3dLibraryEntries.id }).from(scene3dLibraryEntries).where(
        eq(scene3dLibraryEntries.id, entryId),
      )
      if (hidden[0]) return notFound(reply, 'library entry not found')
    }
    if (existing?.scope === 'global') {
      return conflict(reply, 'GLOBAL_ENTRY_READONLY', 'global library entries are read-only')
    }
    if (existing && existing.dramaId !== dramaId) {
      return notFound(reply, 'library entry not found')
    }
    if (existing?.cloneGroupId?.startsWith('stagepack_')) {
      return conflict(reply, 'STAGE_PACK_ENTRY_READONLY', 'installed stage pack entries are read-only')
    }
    await reconcileStageReferenceCaches(db, true)
    const referenced = await db
      .select({ sceneId: scene3dSceneLibraryEntries.sceneId })
      .from(scene3dSceneLibraryEntries)
      .where(and(
        eq(scene3dSceneLibraryEntries.entryId, entryId),
        exists(db.select({ sceneId: scene3dAuthorities.sceneId }).from(scene3dAuthorities)
          .where(eq(scene3dAuthorities.sceneId, scene3dSceneLibraryEntries.sceneId))),
      ))
    if (referenced.length) {
      return conflict(reply, 'ASSET_IN_USE', 'library entry is still referenced by a scene')
    }

    const uniqueBlobIds = [...new Set(parsed.blobRefs.map((ref) => ref.blobId))]
    const visibleBlobIds = await listVisibleStageBlobIds(db, dramaId, true)
    if (uniqueBlobIds.some((blobId) => !visibleBlobIds.has(blobId))) {
      return badRequest(reply, 'blob reference is missing or not visible', 'INVALID_BLOB_REFERENCE')
    }
    const previousRefs = await db
      .select({ blobId: scene3dBlobRefs.blobId })
      .from(scene3dBlobRefs)
      .where(and(
        eq(scene3dBlobRefs.ownerType, 'library_entry'),
        eq(scene3dBlobRefs.ownerId, entryId),
      ))
    const now = Date.now()
    const operationId = createId('stageop')
    const refs = new Map(parsed.blobRefs.map((ref) => [`${ref.blobId}:${ref.role}`, ref]))
    try {
      await db.insert(scene3dWriteOperations).values({
        id: operationId,
        dramaId,
        userId: LOCAL_USER_ID,
        ownerType: 'library_entry',
        ownerId: entryId,
        createdAt: now,
      })
      if (refs.size > 0) {
        await db.insert(scene3dBlobRefs).values([...refs.values()].map((ref) => ({
          dramaId,
          userId: LOCAL_USER_ID,
          ownerType: 'library_entry' as const,
          ownerId: entryId,
          blobId: ref.blobId,
          role: ref.role,
          operationId,
          createdAt: now,
        })))
      }
      const written = await db.insert(scene3dLibraryEntries).values({
        id: entryId,
        dramaId,
        userId: LOCAL_USER_ID,
        kind: parsed.entry.kind,
        name: parsed.entry.name,
        scope: 'drama',
        entryJson: parsed.entry,
        blobRefsJson: parsed.blobRefs,
        referenceOperationId: operationId,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      }).onConflictDoUpdate({
        target: scene3dLibraryEntries.id,
        set: {
          kind: parsed.entry.kind,
          name: parsed.entry.name,
          entryJson: parsed.entry,
          blobRefsJson: parsed.blobRefs,
          referenceOperationId: operationId,
          updatedAt: now,
        },
        setWhere: notExists(db.select().from(scene3dSceneLibraryEntries).where(and(
          eq(scene3dSceneLibraryEntries.entryId, entryId),
          exists(db.select({ sceneId: scene3dAuthorities.sceneId }).from(scene3dAuthorities)
            .where(eq(scene3dAuthorities.sceneId, scene3dSceneLibraryEntries.sceneId))),
        ))),
      }).returning({ id: scene3dLibraryEntries.id })
      if (!written[0]) {
        const error = new Error('library entry is still referenced by a scene')
        Object.assign(error, { code: 'ASSET_IN_USE' })
        throw error
      }
    } catch (error) {
      await db.delete(scene3dBlobRefs).where(and(
        eq(scene3dBlobRefs.ownerType, 'library_entry'),
        eq(scene3dBlobRefs.ownerId, entryId),
        eq(scene3dBlobRefs.operationId, operationId),
      ))
      await db.delete(scene3dWriteOperations).where(eq(scene3dWriteOperations.id, operationId))
      if ((error as { code?: string }).code === 'ASSET_IN_USE') {
        return conflict(reply, 'ASSET_IN_USE', 'library entry is still referenced by a scene')
      }
      throw error
    }
    await db.update(scene3dWriteOperations).set({ state: 'committed' }).where(
      eq(scene3dWriteOperations.id, operationId),
    )
    await db.update(scene3dBlobRefs).set({ cacheState: 'committed' }).where(and(
      eq(scene3dBlobRefs.ownerType, 'library_entry'),
      eq(scene3dBlobRefs.ownerId, entryId),
      eq(scene3dBlobRefs.operationId, operationId),
    ))
    if (existing && existing.referenceOperationId !== operationId) {
      await db.delete(scene3dBlobRefs).where(and(
        eq(scene3dBlobRefs.ownerType, 'library_entry'),
        eq(scene3dBlobRefs.ownerId, entryId),
        eq(scene3dBlobRefs.operationId, existing.referenceOperationId),
      ))
      await db.delete(scene3dWriteOperations).where(
        eq(scene3dWriteOperations.id, existing.referenceOperationId),
      )
    }
    await reapStageBlobs(db, storage, previousRefs.map((ref) => ref.blobId))
    return reply.code(204).send()
  })

  app.delete('/api/dramas/:dramaId/stage-library/entries/:entryId', async (request, reply) => {
    const { dramaId, entryId } = request.params as { dramaId: string; entryId: string }
    const existing = (
      await db.select().from(scene3dLibraryEntries).where(and(
        eq(scene3dLibraryEntries.id, entryId),
        stageCloneVisible(db, scene3dLibraryEntries.cloneGroupId),
      ))
    )[0]
    if (existing?.scope === 'global') {
      return conflict(reply, 'GLOBAL_ENTRY_READONLY', 'global library entries are read-only')
    }
    if (!existing || existing.dramaId !== dramaId) {
      return notFound(reply, 'library entry not found')
    }
    if (existing.cloneGroupId?.startsWith('stagepack_')) {
      return conflict(reply, 'STAGE_PACK_ENTRY_READONLY', 'installed stage pack entries are read-only')
    }
    await reconcileStageReferenceCaches(db, true)
    const scenes = await db
      .select({ libraryEntryIds: scene3dScenes.libraryEntryIdsJson })
      .from(scene3dScenes)
      .where(and(
        eq(scene3dScenes.dramaId, dramaId),
        eq(scene3dScenes.scope, 'drama'),
        stageCloneVisible(db, scene3dScenes.cloneGroupId),
      ))
    if (scenes.some((scene) => scene.libraryEntryIds.includes(entryId))) {
      return conflict(reply, 'ASSET_IN_USE', 'library entry is still referenced by a scene')
    }
    const previousRefs = await db
      .select({ blobId: scene3dBlobRefs.blobId })
      .from(scene3dBlobRefs)
      .where(and(
        eq(scene3dBlobRefs.ownerType, 'library_entry'),
        eq(scene3dBlobRefs.ownerId, entryId),
      ))
    const removed = await db.delete(scene3dLibraryEntries).where(and(
      eq(scene3dLibraryEntries.id, entryId),
      eq(scene3dLibraryEntries.dramaId, dramaId),
      stageCloneVisible(db, scene3dLibraryEntries.cloneGroupId),
      notExists(db.select().from(scene3dSceneLibraryEntries).where(
        eq(scene3dSceneLibraryEntries.entryId, entryId),
      )),
    )).returning({ id: scene3dLibraryEntries.id })
    if (!removed[0]) {
      return conflict(reply, 'ASSET_IN_USE', 'library entry is still referenced by a scene')
    }
    await db.delete(scene3dBlobRefs).where(and(
      eq(scene3dBlobRefs.ownerType, 'library_entry'),
      eq(scene3dBlobRefs.ownerId, entryId),
    ))
    await db.delete(scene3dWriteOperations).where(and(
      eq(scene3dWriteOperations.ownerType, 'library_entry'),
      eq(scene3dWriteOperations.ownerId, entryId),
    ))
    await reapStageBlobs(db, storage, previousRefs.map((ref) => ref.blobId))
    return reply.code(204).send()
  })

  app.get('/api/dramas/:dramaId/stage-library/blobs', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    await reconcileStageReferenceCaches(db, true)
    const blobs = await db.select({ id: scene3dBlobs.id }).from(scene3dBlobs).where(
      eq(scene3dBlobs.dramaId, dramaId),
    )
    const authoritative = await listAuthoritativeStageBlobIds(db)
    const cachedRefs = await db.select({ blobId: scene3dBlobRefs.blobId }).from(scene3dBlobRefs)
    const referenced = new Set([...authoritative, ...cachedRefs.map((ref) => ref.blobId)])
    return {
      blobIds: blobs.map((blob) => blob.id).filter((blobId) => !referenced.has(blobId)),
    }
  })

  app.post('/api/dramas/:dramaId/stage-library/blobs', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    const file = await request.file()
    if (!file) return badRequest(reply, 'multipart request must contain a file', 'MISSING_FILE')
    let buffer: Buffer
    try {
      buffer = await file.toBuffer()
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode === 413) {
        return reply.code(413).send({
          error: { code: 'FILE_TOO_LARGE', message: 'upload exceeds the file size limit' },
        })
      }
      throw error
    }
    return storeStageBlob({ db, storage }, {
      dramaId,
      buffer,
      mimeType: file.mimetype,
    })
  })

  app.get('/api/dramas/:dramaId/stage-library/blobs/:blobId', async (request, reply) => {
    const { dramaId, blobId } = request.params as { dramaId: string; blobId: string }
    const visible = await listVisibleStageBlobIds(db, dramaId)
    if (!visible.has(blobId)) return notFound(reply, 'stage blob not found')
    const row = (
      await db.select().from(scene3dBlobs).where(eq(scene3dBlobs.id, blobId))
    )[0]
    if (!row) return notFound(reply, 'stage blob not found')
    const url = await storage.presignedGetUrl(row.storageKey, app.presignTtlSeconds)
    if (url) return reply.redirect(url)
    const data = await storage.get(row.storageKey)
    if (data === null) return notFound(reply, 'stage blob file missing on disk')
    return reply.header('content-type', row.mimeType).send(data)
  })

  app.delete('/api/dramas/:dramaId/stage-library/blobs/:blobId', async (request, reply) => {
    const { dramaId, blobId } = request.params as { dramaId: string; blobId: string }
    await reconcileStageReferenceCaches(db, true)
    const row = (
      await db.select().from(scene3dBlobs).where(and(
        eq(scene3dBlobs.id, blobId),
        eq(scene3dBlobs.dramaId, dramaId),
      ))
    )[0]
    if (!row) return notFound(reply, 'stage blob not found')
    const authoritativeBlobIds = await listAuthoritativeStageBlobIds(db)
    if (authoritativeBlobIds.has(blobId)) {
      return conflict(reply, 'ASSET_IN_USE', 'stage blob is still referenced')
    }
    const removed = await db.delete(scene3dBlobs).where(and(
      eq(scene3dBlobs.id, blobId),
      eq(scene3dBlobs.dramaId, dramaId),
      notExists(db.select().from(scene3dBlobRefs).where(eq(scene3dBlobRefs.blobId, blobId))),
    )).returning({ storageKey: scene3dBlobs.storageKey })
    if (!removed[0]) {
      return conflict(reply, 'ASSET_IN_USE', 'stage blob is still referenced')
    }
    await storage.delete(removed[0].storageKey)
    return reply.code(204).send()
  })

  app.get('/api/dramas/:dramaId/stage-library/rig-aliases', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const row = (
      await db.select({ value: localPreferences.value }).from(localPreferences).where(and(
        eq(localPreferences.dramaId, dramaId),
        eq(localPreferences.key, RIG_ALIASES_KEY),
      ))
    )[0]
    return { aliases: Array.isArray(row?.value) ? row.value : [] }
  })

  app.put('/api/dramas/:dramaId/stage-library/rig-aliases/:rig', async (request, reply) => {
    const { dramaId, rig } = request.params as { dramaId: string; rig: string }
    const alias = parseRigAlias(request.body, rig)
    if (!alias) return badRequest(reply, 'alias rig must match the route parameter')
    const row = (
      await db.select({ value: localPreferences.value }).from(localPreferences).where(and(
        eq(localPreferences.dramaId, dramaId),
        eq(localPreferences.key, RIG_ALIASES_KEY),
      ))
    )[0]
    const current = Array.isArray(row?.value) ? row.value : []
    const aliases = current.filter((item) => (
      typeof item !== 'object' || item === null || (item as Record<string, unknown>).rig !== rig
    ))
    aliases.push(alias)
    await db.insert(localPreferences).values({
      dramaId,
      key: RIG_ALIASES_KEY,
      value: aliases,
    }).onConflictDoUpdate({
      target: [localPreferences.dramaId, localPreferences.key],
      set: { value: aliases },
    })
    return reply.code(204).send()
  })
}
