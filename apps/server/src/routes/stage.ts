import type { FastifyInstance, FastifyReply } from 'fastify'
import { and, asc, eq, or } from 'drizzle-orm'
import {
  STAGE_STATE_VERSION,
  collectStageLibraryReferences,
  createId,
} from '@dreamloom/script-core'
import type { StageSceneDocument, StageSceneSummary } from '@dreamloom/script-core'
import { LOCAL_USER_ID } from '../identity.js'
import {
  scene3dBlobRefs,
  scene3dLibraryEntries,
  scene3dSceneLibraryEntries,
  scene3dScenes,
  scene3dWriteOperations,
} from '../db/schema.js'
import {
  listVisibleStageBlobIds,
  reapStageBlobs,
  stageCloneVisible,
} from '../stage/blobs.js'
import { importStageScene, publishStageScene } from '../stage/publishing.js'

function badRequest(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: { code: 'BAD_REQUEST', message } })
}

function notFound(reply: FastifyReply, message: string) {
  return reply.code(404).send({ error: { code: 'NOT_FOUND', message } })
}

function conflict(reply: FastifyReply, code: string, message: string) {
  return reply.code(409).send({ error: { code, message } })
}

type SceneRow = typeof scene3dScenes.$inferSelect

function sceneToSummary(row: SceneRow): StageSceneSummary {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    scope: row.scope,
    ...(row.sourceSceneId === null ? {} : { sourceSceneId: row.sourceSceneId }),
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

function sceneToDocument(row: SceneRow): StageSceneDocument {
  return {
    ...sceneToSummary(row),
    state: row.stateJson,
    stateVersion: STAGE_STATE_VERSION,
    libraryEntryIds: row.libraryEntryIdsJson,
  }
}

function parseName(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('name' in body)) return null
  const { name } = body as { name: unknown }
  if (typeof name !== 'string') return null
  const trimmed = name.trim()
  return trimmed.length >= 1 && trimmed.length <= 120 ? trimmed : null
}

function publishingError(
  reply: FastifyReply,
  result: { code: 'NOT_FOUND' | 'INVALID_SOURCE' | 'STAGE_DEPENDENCY_MISSING'; missing?: string[] },
) {
  if (result.code === 'NOT_FOUND') return notFound(reply, 'source scene not found')
  if (result.code === 'INVALID_SOURCE') {
    return conflict(reply, 'STAGE_INVALID_SOURCE', 'scene has the wrong scope or source')
  }
  return reply.code(422).send({
    error: {
      code: result.code,
      message: 'scene library dependencies are missing',
      missing: result.missing ?? [],
    },
  })
}

export function stageRoutes(app: FastifyInstance) {
  const db = app.db

  app.post('/api/workspaces/:workspaceId/scenes3d/:sceneId/publish', async (request, reply) => {
    const { workspaceId, sceneId } = request.params as { workspaceId: string; sceneId: string }
    const result = await publishStageScene(db, workspaceId, sceneId)
    if (!result.ok) return publishingError(reply, result)
    return reply.code(201).send({ scene: sceneToDocument(result.value) })
  })

  app.post('/api/workspaces/:workspaceId/scenes3d/import', async (request, reply) => {
    const { workspaceId } = request.params as { workspaceId: string }
    const body = request.body
    const sourceSceneId = typeof body === 'object' && body !== null && 'sourceSceneId' in body
      ? (body as { sourceSceneId: unknown }).sourceSceneId
      : null
    if (typeof sourceSceneId !== 'string' || sourceSceneId.length === 0) {
      return badRequest(reply, 'sourceSceneId is required')
    }
    const result = await importStageScene(db, workspaceId, sourceSceneId)
    if (!result.ok) return publishingError(reply, result)
    return reply.code(201).send({ scene: sceneToDocument(result.value) })
  })

  app.get('/api/workspaces/:workspaceId/scenes3d', async (request) => {
    const { workspaceId } = request.params as { workspaceId: string }
    const rows = await db
      .select()
      .from(scene3dScenes)
      .where(and(
        eq(scene3dScenes.workspaceId, workspaceId),
        eq(scene3dScenes.scope, workspaceId === 'global' ? 'global' : 'workspace'),
        stageCloneVisible(db, scene3dScenes.cloneGroupId),
      ))
      .orderBy(asc(scene3dScenes.createdAt))
    return { scenes: rows.map(sceneToSummary) }
  })

  app.post('/api/workspaces/:workspaceId/scenes3d', async (request, reply) => {
    const { workspaceId } = request.params as { workspaceId: string }
    const name = parseName(request.body)
    if (name === null) return badRequest(reply, 'name must be between 1 and 120 characters')
    const now = Date.now()
    const rows = await db
      .insert(scene3dScenes)
      .values({
        id: createId('stage'),
        workspaceId,
        userId: LOCAL_USER_ID,
        name,
        scope: 'workspace',
        stateJson: null,
        stateVersion: STAGE_STATE_VERSION,
        libraryEntryIdsJson: [],
        revision: 1,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
    const scene = rows[0]
    if (!scene) throw new Error('scene insert returned no row')
    return reply.code(201).send({ scene: sceneToDocument(scene) })
  })

  app.get('/api/workspaces/:workspaceId/scenes3d/:sceneId', async (request, reply) => {
    const { workspaceId, sceneId } = request.params as { workspaceId: string; sceneId: string }
    const row = (
      await db
        .select()
        .from(scene3dScenes)
        .where(and(
          eq(scene3dScenes.id, sceneId),
          eq(scene3dScenes.workspaceId, workspaceId),
          eq(scene3dScenes.scope, 'workspace'),
          stageCloneVisible(db, scene3dScenes.cloneGroupId),
        ))
    )[0]
    if (!row) return notFound(reply, 'scene not found')
    return { scene: sceneToDocument(row) }
  })

  app.get('/api/scenes3d/:sceneId', async (request, reply) => {
    const { sceneId } = request.params as { sceneId: string }
    const row = (
      await db.select().from(scene3dScenes).where(and(
        eq(scene3dScenes.id, sceneId),
        stageCloneVisible(db, scene3dScenes.cloneGroupId),
      ))
    )[0]
    if (!row) return notFound(reply, 'scene not found')
    return { scene: sceneToSummary(row) }
  })

  app.put('/api/workspaces/:workspaceId/scenes3d/:sceneId', async (request, reply) => {
    const { workspaceId, sceneId } = request.params as { workspaceId: string; sceneId: string }
    const body = request.body
    const name = parseName(body)
    if (name === null) return badRequest(reply, 'name must be between 1 and 120 characters')
    if (typeof body !== 'object' || body === null || !('state' in body) || !('expectedRevision' in body)) {
      return badRequest(reply, 'state and expectedRevision are required')
    }
    const { state, expectedRevision } = body as { state: unknown; expectedRevision: unknown }
    if (!Number.isInteger(expectedRevision)) return badRequest(reply, 'expectedRevision must be an integer')

    const scene = (
      await db
        .select()
        .from(scene3dScenes)
        .where(and(
          eq(scene3dScenes.id, sceneId),
          eq(scene3dScenes.workspaceId, workspaceId),
          eq(scene3dScenes.scope, 'workspace'),
          stageCloneVisible(db, scene3dScenes.cloneGroupId),
        ))
    )[0]
    if (!scene) return notFound(reply, 'scene not found')

    const currentEntries = await db
      .select({ id: scene3dLibraryEntries.id })
      .from(scene3dLibraryEntries)
      .where(and(
        or(
          eq(scene3dLibraryEntries.workspaceId, workspaceId),
          eq(scene3dLibraryEntries.scope, 'global'),
        ),
        stageCloneVisible(db, scene3dLibraryEntries.cloneGroupId),
      ))
    const candidateIds = [
      ...new Set([
        ...currentEntries.map((entry) => entry.id),
        ...scene.libraryEntryIdsJson,
      ]),
    ]
    const libraryEntryIds = [...collectStageLibraryReferences(state, candidateIds)]
    const knownEntryIds = new Set(currentEntries.map((entry) => entry.id))
    const persistedEntryIds = libraryEntryIds.filter((entryId) => knownEntryIds.has(entryId))
    const visibleBlobIds = await listVisibleStageBlobIds(db, workspaceId, true)
    const textureBlobIds = [...collectStageLibraryReferences(state, [...visibleBlobIds])]
    const previousRefs = await db
      .select({ blobId: scene3dBlobRefs.blobId })
      .from(scene3dBlobRefs)
      .where(and(
        eq(scene3dBlobRefs.ownerType, 'scene'),
        eq(scene3dBlobRefs.ownerId, sceneId),
      ))
    const operationId = createId('stageop')
    const now = Date.now()
    try {
      await db.insert(scene3dWriteOperations).values({
        id: operationId,
        workspaceId,
        userId: LOCAL_USER_ID,
        ownerType: 'scene',
        ownerId: sceneId,
        createdAt: now,
      })
      if (persistedEntryIds.length > 0) {
        await db.insert(scene3dSceneLibraryEntries).values(persistedEntryIds.map((entryId) => ({
          workspaceId,
          userId: LOCAL_USER_ID,
          sceneId,
          entryId,
          operationId,
          createdAt: now,
        })))
      }
      if (textureBlobIds.length > 0) {
        await db.insert(scene3dBlobRefs).values(textureBlobIds.map((blobId) => ({
          workspaceId,
          userId: LOCAL_USER_ID,
          ownerType: 'scene' as const,
          ownerId: sceneId,
          blobId,
          role: 'texture' as const,
          operationId,
          createdAt: now,
        })))
      }
    } catch {
      await db.delete(scene3dSceneLibraryEntries).where(
        eq(scene3dSceneLibraryEntries.operationId, operationId),
      )
      await db.delete(scene3dBlobRefs).where(and(
        eq(scene3dBlobRefs.ownerType, 'scene'),
        eq(scene3dBlobRefs.ownerId, sceneId),
        eq(scene3dBlobRefs.operationId, operationId),
      ))
      await db.delete(scene3dWriteOperations).where(eq(scene3dWriteOperations.id, operationId))
      return badRequest(reply, 'scene dependency is no longer available')
    }
    const rows = await db
      .update(scene3dScenes)
      .set({
        name,
        stateJson: state,
        libraryEntryIdsJson: libraryEntryIds,
        blobRefsJson: textureBlobIds.map((blobId) => ({ blobId, role: 'texture' as const })),
        referenceOperationId: operationId,
        revision: scene.revision + 1,
        updatedAt: now,
      })
      .where(and(
        eq(scene3dScenes.id, sceneId),
        eq(scene3dScenes.workspaceId, workspaceId),
        eq(scene3dScenes.revision, expectedRevision as number),
        eq(scene3dScenes.scope, 'workspace'),
        stageCloneVisible(db, scene3dScenes.cloneGroupId),
      ))
      .returning()
    if (!rows[0]) {
      await db.delete(scene3dSceneLibraryEntries).where(
        eq(scene3dSceneLibraryEntries.operationId, operationId),
      )
      await db.delete(scene3dBlobRefs).where(and(
        eq(scene3dBlobRefs.ownerType, 'scene'),
        eq(scene3dBlobRefs.ownerId, sceneId),
        eq(scene3dBlobRefs.operationId, operationId),
      ))
      await db.delete(scene3dWriteOperations).where(eq(scene3dWriteOperations.id, operationId))
      return conflict(reply, 'REVISION_CONFLICT', 'scene was modified elsewhere')
    }
    await db.update(scene3dWriteOperations).set({ state: 'committed' }).where(
      eq(scene3dWriteOperations.id, operationId),
    )
    await db.update(scene3dBlobRefs).set({ cacheState: 'committed' }).where(and(
      eq(scene3dBlobRefs.ownerType, 'scene'),
      eq(scene3dBlobRefs.ownerId, sceneId),
      eq(scene3dBlobRefs.operationId, operationId),
    ))
    await db.update(scene3dSceneLibraryEntries).set({ cacheState: 'committed' }).where(and(
      eq(scene3dSceneLibraryEntries.sceneId, sceneId),
      eq(scene3dSceneLibraryEntries.operationId, operationId),
    ))
    if (scene.referenceOperationId !== operationId) {
      await db.delete(scene3dBlobRefs).where(and(
        eq(scene3dBlobRefs.ownerType, 'scene'),
        eq(scene3dBlobRefs.ownerId, sceneId),
        eq(scene3dBlobRefs.operationId, scene.referenceOperationId),
      ))
      await db.delete(scene3dSceneLibraryEntries).where(and(
        eq(scene3dSceneLibraryEntries.sceneId, sceneId),
        eq(scene3dSceneLibraryEntries.operationId, scene.referenceOperationId),
      ))
      await db.delete(scene3dWriteOperations).where(
        eq(scene3dWriteOperations.id, scene.referenceOperationId),
      )
    }
    await reapStageBlobs(db, app.storage, previousRefs.map((ref) => ref.blobId))
    return { scene: sceneToDocument(rows[0]) }
  })

  app.delete('/api/workspaces/:workspaceId/scenes3d/:sceneId', async (request, reply) => {
    const { workspaceId, sceneId } = request.params as { workspaceId: string; sceneId: string }
    const previousRefs = await db
      .select({ blobId: scene3dBlobRefs.blobId })
      .from(scene3dBlobRefs)
      .where(and(
        eq(scene3dBlobRefs.ownerType, 'scene'),
        eq(scene3dBlobRefs.ownerId, sceneId),
      ))
    const rows = await db
      .delete(scene3dScenes)
      .where(and(
        eq(scene3dScenes.id, sceneId),
        eq(scene3dScenes.workspaceId, workspaceId),
        eq(scene3dScenes.scope, 'workspace'),
        stageCloneVisible(db, scene3dScenes.cloneGroupId),
      ))
      .returning({ id: scene3dScenes.id })
    if (!rows[0]) return notFound(reply, 'scene not found')
    await db.delete(scene3dBlobRefs).where(and(
      eq(scene3dBlobRefs.ownerType, 'scene'),
      eq(scene3dBlobRefs.ownerId, sceneId),
    ))
    await db.delete(scene3dWriteOperations).where(and(
      eq(scene3dWriteOperations.ownerType, 'scene'),
      eq(scene3dWriteOperations.ownerId, sceneId),
    ))
    await reapStageBlobs(db, app.storage, previousRefs.map((ref) => ref.blobId))
    return reply.code(204).send()
  })
}
