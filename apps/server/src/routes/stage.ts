import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { and, asc, eq, exists, getTableColumns, inArray, notExists, or } from 'drizzle-orm'
import jsonPatch from 'fast-json-patch'
import { imageSize } from 'image-size'
import { z } from 'zod'
import {
  STAGE_STATE_VERSION,
  stageCatalogChange,
  collectStageLibraryReferences,
  createId,
} from '@dreamloom/script-core'
import type { StageCatalogChange, StageSceneDocument, StageSceneSummary } from '@dreamloom/script-core'
import { moveStaticTarget } from '@dreamloom/script-core/p3'
import { writeDbBatch } from '../db/index.js'
import {
  dramaMembers,
  dramas,
  scene3dBlobRefs,
  scene3dBlobs,
  scene3dLibraryEntries,
  scene3dPatchReceipts,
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
import { StageError } from '../stage/authority/manager.js'
import { createAuthorityScene, initialAuthorityRows, isLegacyScene } from '../stage/authority/store.js'
import { stageProtocolRoutes } from './stageProtocol.js'
import { dramaRoleFor, requirePrincipal, requireTenant, stageSceneRoute as scenePath } from '../tenancy.js'
import type { StageSceneChangedEvent } from '../realtime/event-bus.js'
import { cameraSceneCatalogRoute, cameraSceneDuplicateRoute, cameraScenesRoute } from '../agent/delegated-routes.js'

const patchMediaType = 'application/json-patch+json'

function sceneETag(revision: number) {
  return `"${revision}"`
}

function badRequest(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: { code: 'BAD_REQUEST', message } })
}

function notFound(reply: FastifyReply, message: string) {
  return reply.code(404).send({ error: { code: 'NOT_FOUND', message } })
}

function conflict(reply: FastifyReply, code: string, message: string) {
  return reply.code(409).send({ error: { code, message } })
}

function stale(reply: FastifyReply, revision: number) {
  return reply.header('ETag', sceneETag(revision)).code(412).send({
    error: { code: 'REVISION_CONFLICT', message: 'scene was modified elsewhere' },
  })
}

function preconditionRequired(reply: FastifyReply) {
  return reply.code(428).send({ error: { code: 'PRECONDITION_REQUIRED', message: 'If-Match is required' } })
}

function idempotencyKey(request: FastifyRequest) {
  const key = request.headers['idempotency-key']
  return typeof key === 'string' && /^[\x21-\x2b\x2d-\x7e]{1,128}$/.test(key) ? key : undefined
}

const collaborationSchema = z.object({ enabled: z.boolean() }).strict()
const moveSchema = z.object({
  sessionId: z.string().min(1).max(128).regex(/\S/),
  uid: z.string().min(1).max(256).regex(/\S/),
  position: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
}).strict()

type SceneRow = typeof scene3dScenes.$inferSelect

const summaryColumns = {
  id: scene3dScenes.id,
  dramaId: scene3dScenes.dramaId,
  name: scene3dScenes.name,
  scope: scene3dScenes.scope,
  sourceSceneId: scene3dScenes.sourceSceneId,
  coverVersion: scene3dScenes.coverVersion,
  coverLocked: scene3dScenes.coverLocked,
  revision: scene3dScenes.revision,
  createdAt: scene3dScenes.createdAt,
  updatedAt: scene3dScenes.updatedAt,
}

const coverSchema = z.object({
  expectedRevision: z.number().int().positive(),
  previousLock: z.string().min(1).max(128).nullable(),
  locked: z.boolean(),
  jpeg: z.string().max(256 * 1024).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict()

function sceneToSummary(row: Pick<SceneRow, keyof typeof summaryColumns>): StageSceneSummary {
  return {
    id: row.id,
    dramaId: row.dramaId,
    name: row.name,
    scope: row.scope,
    ...(row.sourceSceneId === null ? {} : { sourceSceneId: row.sourceSceneId }),
    ...(row.coverVersion && { coverVersion: row.coverVersion, coverLocked: row.coverLocked }),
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

function sceneResponse(row: SceneRow, legacy: boolean, canEdit: boolean) {
  return {
    scene: sceneToDocument(row),
    protocol: legacy ? 3 : 4,
    collaboration: row.collaboration,
    canEdit,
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

export function stageRoutes(app: FastifyInstance, options: {
  browserCamera?: ReturnType<typeof import('../agent/browser-camera.js').createBrowserCamera>
} = {}) {
  const db = app.db

  app.addContentTypeParser(patchMediaType, { parseAs: 'string' }, app.getDefaultJsonParser('error', 'error'))

  function createdScene(request: FastifyRequest, reply: FastifyReply, scene: SceneRow, legacy: boolean) {
    const { dramaId, userId, role } = requireTenant(request)
    if (request.cameraTurnIsActive) app.events.publish({
      type: 'entities.changed', dramaId, kinds: ['stageScenes'], sourceUserId: userId,
    })
    return reply.code(201).send(sceneResponse(scene, legacy, role !== 'viewer'))
  }

  function sceneScope(dramaId: string, sceneId: string) {
    return and(
      eq(scene3dScenes.id, sceneId),
      eq(scene3dScenes.dramaId, dramaId),
      eq(scene3dScenes.scope, 'drama'),
      stageCloneVisible(db, scene3dScenes.cloneGroupId),
    )
  }

  async function readScene(dramaId: string, sceneId: string) {
    const [scene] = await db.select().from(scene3dScenes).where(sceneScope(dramaId, sceneId))
    return scene
  }

  // Include authorization in the same statement as the write, even if the role
  // changed while a request was in progress.
  function canWrite(dramaId: string, userId: string) {
    return exists(db.select({ id: dramas.id }).from(dramaMembers)
      .innerJoin(dramas, eq(dramaMembers.dramaId, dramas.id))
      .where(and(
        eq(dramaMembers.dramaId, dramaId),
        eq(dramaMembers.userId, userId),
        inArray(dramaMembers.role, ['editor', 'owner']),
      )))
  }

  const prepareImport = stageProtocolRoutes(app, readScene, canWrite)

  function receiptQuery(dramaId: string, sceneId: string, userId: string, commitId: string) {
    return db.select().from(scene3dPatchReceipts).where(and(
      eq(scene3dPatchReceipts.dramaId, dramaId),
      eq(scene3dPatchReceipts.sceneId, sceneId),
      eq(scene3dPatchReceipts.userId, userId),
      eq(scene3dPatchReceipts.commitId, commitId),
    ))
  }

  options.browserCamera?.register(app, async (dramaId, sceneId) => {
    const [scene] = await db.select({ collaboration: scene3dScenes.collaboration, legacy: isLegacyScene(db) })
      .from(scene3dScenes).where(sceneScope(dramaId, sceneId))
    return scene && { collaboration: scene.collaboration, legacy: Boolean(scene.legacy) }
  })

  app.post(cameraSceneDuplicateRoute, async (request, reply) => {
    const { dramaId, sceneId } = request.params as { dramaId: string; sceneId: string }
    const name = parseName(request.body)
    if (name === null) return badRequest(reply, 'name must be between 1 and 120 characters')
    const [original] = await db.select({ source: scene3dScenes, legacy: isLegacyScene(db) })
      .from(scene3dScenes).where(sceneScope(dramaId, sceneId))
    if (!original) return notFound(reply, 'scene not found')
    const { source, legacy } = original
    const inherit = (request.body as { inheritProtocol?: unknown }).inheritProtocol
    if (inherit !== undefined && typeof inherit !== 'boolean') return badRequest(reply, 'invalid inheritProtocol')
    const shared = inherit === true && !legacy

    const userId = requirePrincipal(request).userId
    const id = createId('stage')
    const operationId = createId('stageop')
    const now = Date.now()
    const owner = { dramaId, userId, createdAt: now }
    const copy: SceneRow = {
      ...source,
      collaboration: shared,
      ...owner,
      id,
      name,
      sourceSceneId: source.id,
      referenceOperationId: operationId,
      cloneGroupId: null,
      revision: 1,
      updatedAt: now,
    }

    // Older scenes can retain missing dependencies in their state. Index the ones that still exist.
    const entries = source.libraryEntryIdsJson.length === 0 ? [] : await db.select({ id: scene3dLibraryEntries.id })
      .from(scene3dLibraryEntries).where(and(
        inArray(scene3dLibraryEntries.id, source.libraryEntryIdsJson),
        or(eq(scene3dLibraryEntries.dramaId, dramaId), eq(scene3dLibraryEntries.scope, 'global')),
        stageCloneVisible(db, scene3dLibraryEntries.cloneGroupId),
      ))
    const blobs = source.blobRefsJson.length === 0 ? [] : await db.select({ id: scene3dBlobs.id })
      .from(scene3dBlobs).where(
        inArray(scene3dBlobs.id, source.blobRefsJson.map(({ blobId }) => blobId)),
      )
    const blobIds = new Set(blobs.map((blob) => blob.id))
    const blobRefs = source.blobRefsJson.filter(({ blobId }) => blobIds.has(blobId))
    const guard = db.select({ id: scene3dScenes.id }).from(scene3dScenes).where(and(
      sceneScope(dramaId, sceneId), canWrite(dramaId, userId), eq(scene3dScenes.revision, source.revision),
    ))
    const reference = { ...owner, operationId, cacheState: 'committed' as const }
    if (request.cameraTurnIsActive && !await request.cameraTurnIsActive()) {
      return inactiveTurn(reply)
    }
    const saved = await writeDbBatch(db, guard, [
      db.insert(scene3dScenes).values(copy),
      ...(shared ? initialAuthorityRows(db, copy) : []),
      db.insert(scene3dWriteOperations).values({
        ...owner, id: operationId, ownerType: 'scene', ownerId: id, state: 'committed',
      }),
      ...(entries.length > 0 ? [db.insert(scene3dSceneLibraryEntries).values(entries.map((entry) => ({
        ...reference, sceneId: id, entryId: entry.id,
      })))] : []),
      ...(blobRefs.length > 0 ? [db.insert(scene3dBlobRefs).values(blobRefs.map((ref) => ({
        ...ref, ...reference, ownerType: 'scene' as const, ownerId: id,
      })))] : []),
    ])
    if (!saved) {
      return await readScene(dramaId, sceneId)
        ? conflict(reply, 'REVISION_CONFLICT', 'source scene was modified elsewhere')
        : notFound(reply, 'scene not found')
    }
    return createdScene(request, reply, copy, !shared)
  })

  async function respondToClone(reply: FastifyReply, pending: ReturnType<typeof importStageScene>) {
    try {
      const result = await pending
      if (!result.ok) return publishingError(reply, result)
      const scene = result.value
      return reply.code(201).send(sceneResponse(scene, !scene.collaboration, scene.scope === 'drama'))
    } catch (error) {
      if (!(error instanceof StageError)) throw error
      return reply.code(error.statusCode).send({ error: { code: 'STAGE_AUTHORITY', message: error.message } })
    }
  }

  app.post('/api/dramas/:dramaId/scenes3d/:sceneId/publish', async (request, reply) => {
    const { dramaId, sceneId } = request.params as { dramaId: string; sceneId: string }
    const { userId } = requireTenant(request)
    return respondToClone(reply, publishStageScene(db, dramaId, sceneId, {
      userId, canWrite: canWrite(dramaId, userId),
    }))
  })

  app.post('/api/dramas/:dramaId/scenes3d/import', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    const parsed = z.object({
      sourceSceneId: z.string().min(1),
      protocol: z.union([z.literal(3), z.literal(4)]).optional(),
    }).safeParse(request.body)
    if (!parsed.success) return badRequest(reply, 'Expected sourceSceneId and optional protocol 3 or 4')
    const { sourceSceneId, protocol } = parsed.data
    const { userId } = requireTenant(request)
    return respondToClone(reply, importStageScene(db, dramaId, sourceSceneId, {
      userId, canWrite: canWrite(dramaId, userId),
    }, protocol === 4 ? prepareImport : undefined))
  })

  app.get(cameraScenesRoute, async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const rows = await db
      .select(summaryColumns)
      .from(scene3dScenes)
      .where(and(
        eq(scene3dScenes.dramaId, dramaId),
        eq(scene3dScenes.scope, dramaId === 'global' ? 'global' : 'drama'),
        stageCloneVisible(db, scene3dScenes.cloneGroupId),
      ))
      .orderBy(asc(scene3dScenes.createdAt))
    return { scenes: rows.map(sceneToSummary) }
  })

  app.get(`${scenePath}/cover`, async (request, reply) => {
    const { dramaId, sceneId } = request.params as { dramaId: string; sceneId: string }
    const [cover] = await db.select({
      jpeg: scene3dScenes.coverJpeg, version: scene3dScenes.coverVersion,
    }).from(scene3dScenes).where(and(
      eq(scene3dScenes.id, sceneId),
      eq(scene3dScenes.dramaId, dramaId),
      eq(scene3dScenes.scope, dramaId === 'global' ? 'global' : 'drama'),
      stageCloneVisible(db, scene3dScenes.cloneGroupId),
    ))
    if (!cover) return notFound(reply, 'scene not found')
    reply.header('Cache-Control', 'private, no-cache')
    if (!cover.jpeg) return reply.code(204).send()
    const etag = `"${cover.version}"`
    reply.header('ETag', etag)
    if (request.headers['if-none-match'] === etag) return reply.code(304).send()
    return reply.type('image/jpeg').header('X-Content-Type-Options', 'nosniff').send(Buffer.from(cover.jpeg, 'base64'))
  })

  app.put(`${scenePath}/cover`, { bodyLimit: 270 * 1024 }, async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    const { sceneId } = request.params as { sceneId: string }
    const parsed = coverSchema.safeParse(request.body)
    if (!parsed.success) return badRequest(reply, 'invalid scene cover')
    const { expectedRevision, previousLock, locked, jpeg } = parsed.data
    try {
      const { type, width, height } = imageSize(Buffer.from(jpeg, 'base64'))
      if (type !== 'jpg' || width !== 640 || height !== 360) return badRequest(reply, 'expected a 640x360 JPEG')
    } catch {
      return badRequest(reply, 'invalid scene cover image')
    }
    // A cover must not advance the scene revision or invalidate the editor's next patch.
    const coverVersion = createId('cover')
    const [saved] = await db.update(scene3dScenes).set({ coverVersion, coverLocked: locked, coverJpeg: jpeg })
      .where(and(
        sceneScope(dramaId, sceneId),
        canWrite(dramaId, userId),
        eq(scene3dScenes.revision, expectedRevision),
        eq(scene3dScenes.coverLocked, previousLock !== null),
        previousLock === null ? undefined : eq(scene3dScenes.coverVersion, previousLock),
      )).returning({ id: scene3dScenes.id })
    if (!saved) {
      if (!await readScene(dramaId, sceneId)) return notFound(reply, 'scene not found')
      return conflict(reply, 'COVER_CONFLICT', 'scene or cover changed')
    }
    return { coverVersion, coverLocked: locked }
  })

  app.post(cameraScenesRoute, async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    const name = parseName(request.body)
    if (name === null) return badRequest(reply, 'name must be between 1 and 120 characters')
    if (request.cameraTurnIsActive && !await request.cameraTurnIsActive()) {
      return inactiveTurn(reply)
    }
    const now = Date.now()
    const protocol = (request.body as { protocol?: unknown }).protocol
    const input = {
      id: createId('stage'), dramaId, userId: requirePrincipal(request).userId, name,
      stateVersion: STAGE_STATE_VERSION, createdAt: now,
    }
    if (protocol === 4) {
      const saved = await createAuthorityScene(db, input, canWrite(dramaId, input.userId))
      if (!saved) return reply.code(403).send({ error: { code: 'FORBIDDEN', message: 'Editor access required' } })
      const scene = await readScene(dramaId, input.id)
      if (!scene) return notFound(reply, 'scene not found')
      return createdScene(request, reply, scene, false)
    }
    if (protocol !== undefined && protocol !== 3) return badRequest(reply, 'unsupported scene protocol')
    const rows = await db
      .insert(scene3dScenes)
      .values({
        ...input,
        scope: 'drama',
        stateJson: null,
        libraryEntryIdsJson: [],
        revision: 1,
        updatedAt: now,
      })
      .returning()
    const scene = rows[0]
    if (!scene) throw new Error('scene insert returned no row')
    return createdScene(request, reply, scene, true)
  })

  async function readRevision(dramaId: string, sceneId: string) {
    const [scene] = await db.select({ revision: scene3dScenes.revision, legacy: isLegacyScene(db) }).from(scene3dScenes)
      .where(sceneScope(dramaId, sceneId))
    return scene
  }

  // Revision polls must not decode and serialize an entire scene on the server.
  app.head(scenePath, async (request, reply) => {
    const { dramaId, sceneId } = request.params as { dramaId: string; sceneId: string }
    const scene = await readRevision(dramaId, sceneId)
    if (!scene) return notFound(reply, 'scene not found')
    return reply.header('ETag', sceneETag(scene.revision)).header('Cache-Control', 'no-store').send()
  })

  app.get(scenePath, async (request, reply) => {
    const { dramaId, sceneId } = request.params as { dramaId: string; sceneId: string }
    const [row] = await db.select({ ...getTableColumns(scene3dScenes), legacy: isLegacyScene(db) })
      .from(scene3dScenes).where(sceneScope(dramaId, sceneId))
    if (!row) return notFound(reply, 'scene not found')
    reply.header('ETag', sceneETag(row.revision)).header('Cache-Control', 'no-store')
    return sceneResponse(row, Boolean(row.legacy), requireTenant(request).role !== 'viewer')
  })

  function acknowledge(reply: FastifyReply, revision: number) {
    return reply.header('ETag', sceneETag(revision)).send({ revision })
  }

  async function failedWrite(reply: FastifyReply, dramaId: string, sceneId: string, userId: string) {
    const [current] = await db.select({ revision: scene3dScenes.revision }).from(scene3dScenes)
      .where(and(sceneScope(dramaId, sceneId), canWrite(dramaId, userId)))
    return current ? stale(reply, current.revision) : notFound(reply, 'scene not found')
  }

  app.post(`${scenePath}/collaboration`, async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    const { sceneId } = request.params as { sceneId: string }
    const ifMatch = request.headers['if-match']
    if (ifMatch === undefined) return preconditionRequired(reply)
    const parsed = collaborationSchema.safeParse(request.body)
    if (!parsed.success) return badRequest(reply, 'enabled must be a boolean')
    const scene = await readRevision(dramaId, sceneId)
    if (!scene) return notFound(reply, 'scene not found')
    if (ifMatch !== sceneETag(scene.revision)) return stale(reply, scene.revision)

    if (!scene.legacy) return conflict(reply, 'PROTOCOL_REQUIRED', 'use the scene authority')

    // A mode change fences out pending writes, including those from before an enable/disable cycle.
    const revision = scene.revision + 1
    const [saved] = await db.update(scene3dScenes)
      .set({ collaboration: parsed.data.enabled, revision, updatedAt: Date.now() })
      .where(and(sceneScope(dramaId, sceneId), canWrite(dramaId, userId), isLegacyScene(db),
        eq(scene3dScenes.revision, scene.revision)))
      .returning({ id: scene3dScenes.id })
    if (!saved) return failedWrite(reply, dramaId, sceneId, userId)
    app.stageEvents.publish({ type: 'stage.scene.changed', dramaId, sceneId, revision })
    return acknowledge(reply, revision)
  })

  app.post(`${scenePath}/moves`, async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    const { sceneId } = request.params as { sceneId: string }
    const ifMatch = request.headers['if-match']
    if (ifMatch === undefined) return preconditionRequired(reply)
    const key = idempotencyKey(request)
    if (!key) return badRequest(reply, 'a valid Idempotency-Key is required')
    const parsed = moveSchema.safeParse(request.body)
    if (!parsed.success) return badRequest(reply, 'a sessionId, uid and finite position are required')
    const { sessionId, uid, position } = parsed.data
    const [scene] = await db.select({
      stateJson: scene3dScenes.stateJson, revision: scene3dScenes.revision,
      collaboration: scene3dScenes.collaboration, legacy: isLegacyScene(db),
    }).from(scene3dScenes).where(sceneScope(dramaId, sceneId))
    if (!scene) return notFound(reply, 'scene not found')
    if (!scene.legacy) return conflict(reply, 'PROTOCOL_REQUIRED', 'use the scene authority')

    // A comma cannot occur in a PATCH key. Session IDs partition retries, never grant access.
    const commitId = JSON.stringify(['move', sessionId, key])
    const requestHash = createHash('sha256').update(JSON.stringify([ifMatch, uid, position])).digest('hex')
    const getReceipt = () => receiptQuery(dramaId, sceneId, userId, commitId)
    const replay = (previous: typeof scene3dPatchReceipts.$inferSelect) =>
      previous.requestHash === requestHash
        ? acknowledge(reply, previous.revision)
        : conflict(reply, 'IDEMPOTENCY_KEY_REUSED', 'idempotency key was used with a different move')
    const [previous] = await getReceipt()
    if (previous) return replay(previous)
    if (!scene.collaboration) return conflict(reply, 'COLLABORATION_DISABLED', 'scene collaboration is disabled')
    if (ifMatch !== sceneETag(scene.revision)) return stale(reply, scene.revision)

    let stateJson: unknown
    try {
      stateJson = moveStaticTarget(scene.stateJson, uid, position)
    } catch {
      return reply.code(422).send({ error: { code: 'INVALID_MOVE_TARGET', message: 'invalid static move target' } })
    }

    // A position-only command cannot change any library or blob dependency.
    const revision = scene.revision + 1
    const update = db.update(scene3dScenes).set({ stateJson, revision, updatedAt: Date.now() })
      .where(and(
        sceneScope(dramaId, sceneId),
        canWrite(dramaId, userId),
        isLegacyScene(db),
        eq(scene3dScenes.collaboration, true),
        eq(scene3dScenes.revision, scene.revision),
        notExists(getReceipt()),
      )).returning({ id: scene3dScenes.id })
    const saved = await writeDbBatch(db, update, [
      db.insert(scene3dPatchReceipts).values({ dramaId, sceneId, userId, commitId, requestHash, revision }),
    ])
    if (!saved) {
      const [winner] = await getReceipt()
      return winner ? replay(winner) : failedWrite(reply, dramaId, sceneId, userId)
    }
    app.stageEvents.publish({ type: 'stage.scene.changed', dramaId, sceneId, revision })
    return acknowledge(reply, revision)
  })

  app.get<{ Params: { dramaId: string; sceneId: string } }>(`${scenePath}/events`, {
    websocket: true,
    preHandler: async (request, reply) => {
      const { origin, host } = request.headers
      if (origin !== undefined && URL.parse(origin)?.host !== host) {
        return reply.code(403).send()
      }
      const { dramaId, sceneId } = request.params
      if (!await readRevision(dramaId, sceneId)) return notFound(reply, 'scene not found')
    },
  }, (socket, request) => {
    const { dramaId, sceneId } = request.params
    const { userId } = requireTenant(request)
    const checkAccess = async (event?: StageSceneChangedEvent) => {
      if (!await dramaRoleFor(db, dramaId, userId)) return socket.close(1008)
      if (socket.readyState !== socket.OPEN) return
      if (event) socket.send(JSON.stringify(event))
      else socket.ping()
    }
    const send = (event?: StageSceneChangedEvent) => {
      void checkAccess(event).catch(() => socket.close(1011))
    }
    const unsubscribe = app.stageEvents.subscribe(dramaId, (event) => {
      if (event.sceneId === sceneId) send(event)
    })
    const heartbeat = setInterval(() => send(), 25_000)
    socket.once('close', () => {
      clearInterval(heartbeat)
      unsubscribe()
    })
    socket.on('error', () => socket.terminate())
    void readRevision(dramaId, sceneId).then((scene) => {
      if (scene) send({ type: 'stage.scene.changed', dramaId, sceneId, revision: scene.revision })
      else socket.close(1008)
    }).catch(() => socket.close(1011))
  })

  app.get('/api/scenes3d/:sceneId', async (request, reply) => {
    const { sceneId } = request.params as { sceneId: string }
    const row = (
      await db.select().from(scene3dScenes).where(and(
        eq(scene3dScenes.id, sceneId),
        stageCloneVisible(db, scene3dScenes.cloneGroupId),
      ))
    )[0]
    if (!row || (row.scope !== 'global' && !await dramaRoleFor(db, row.dramaId, requirePrincipal(request).userId))) {
      return notFound(reply, 'scene not found')
    }
    return { scene: sceneToSummary(row) }
  })

  async function saveScene(request: FastifyRequest, reply: FastifyReply) {
    const { dramaId, sceneId } = request.params as { dramaId: string; sceneId: string }
    const body = request.body
    const isPatch = request.method === 'PATCH'
    const userId = requirePrincipal(request).userId
    const scene = await readScene(dramaId, sceneId)
    if (!scene) return notFound(reply, 'scene not found')

    let name: string
    let state: unknown
    let expectedRevision: number
    let receipt: typeof scene3dPatchReceipts.$inferInsert | undefined
    const getReceipt = (commitId: string) => receiptQuery(dramaId, sceneId, userId, commitId)
    const patchSaved = (revision: number) => reply.header('ETag', sceneETag(revision)).code(204).send()
    const replay = (previous: typeof scene3dPatchReceipts.$inferSelect, requestHash: string) =>
      previous.requestHash === requestHash
        ? patchSaved(previous.revision)
        : conflict(reply, 'IDEMPOTENCY_KEY_REUSED', 'idempotency key was used with a different scene patch')
    if (scene.collaboration) return conflict(reply, 'COLLABORATION_ENABLED', 'shared scenes require their collaboration protocol')

    if (isPatch) {
      if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== patchMediaType) {
        return reply.header('Accept-Patch', patchMediaType).code(415).send()
      }
      const ifMatch = request.headers['if-match']
      if (ifMatch === undefined) return preconditionRequired(reply)
      const commitId = idempotencyKey(request)
      if (!commitId) {
        return badRequest(reply, 'a valid Idempotency-Key is required')
      }
      if (!Array.isArray(body)) return badRequest(reply, 'a JSON Patch array is required')
      const requestHash = createHash('sha256').update(JSON.stringify([ifMatch, body])).digest('hex')
      const [previous] = await getReceipt(commitId)
      if (previous) return replay(previous, requestHash)
      if (ifMatch !== sceneETag(scene.revision)) return stale(reply, scene.revision)
      try {
        state = jsonPatch.applyPatch(structuredClone(scene.stateJson), body, true).newDocument
      } catch {
        return reply.code(422).send({ error: { code: 'INVALID_SCENE_PATCH', message: 'scene patch could not be applied' } })
      }
      name = scene.name
      expectedRevision = scene.revision
      receipt = { dramaId, sceneId, userId, commitId, requestHash, revision: expectedRevision + 1 }
    } else {
      const parsedName = parseName(body)
      if (parsedName === null) return badRequest(reply, 'name must be between 1 and 120 characters')
      if (typeof body !== 'object' || body === null || !('state' in body) || !('expectedRevision' in body)) {
        return badRequest(reply, 'state and expectedRevision are required')
      }
      if (typeof body.expectedRevision !== 'number' || !Number.isInteger(body.expectedRevision)) {
        return badRequest(reply, 'expectedRevision must be an integer')
      }
      name = parsedName
      state = body.state
      expectedRevision = body.expectedRevision
      if (expectedRevision !== scene.revision) return conflict(reply, 'REVISION_CONFLICT', 'scene was modified elsewhere')
    }

    const currentEntries = await db
      .select({ id: scene3dLibraryEntries.id })
      .from(scene3dLibraryEntries)
      .where(and(
        or(
          eq(scene3dLibraryEntries.dramaId, dramaId),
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
    const visibleBlobIds = await listVisibleStageBlobIds(db, dramaId, true)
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
        dramaId,
        userId,
        ownerType: 'scene',
        ownerId: sceneId,
        createdAt: now,
      })
      if (persistedEntryIds.length > 0) {
        await db.insert(scene3dSceneLibraryEntries).values(persistedEntryIds.map((entryId) => ({
          dramaId,
          userId,
          sceneId,
          entryId,
          operationId,
          createdAt: now,
        })))
      }
      if (textureBlobIds.length > 0) {
        await db.insert(scene3dBlobRefs).values(textureBlobIds.map((blobId) => ({
          dramaId,
          userId,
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
    const updated = {
      name,
      stateJson: state,
      libraryEntryIdsJson: libraryEntryIds,
      blobRefsJson: textureBlobIds.map((blobId) => ({ blobId, role: 'texture' as const })),
      referenceOperationId: operationId,
      revision: expectedRevision + 1,
      updatedAt: now,
    }
    const update = db
      .update(scene3dScenes)
      .set(updated)
      .where(and(
        sceneScope(dramaId, sceneId),
        canWrite(dramaId, userId),
        isLegacyScene(db),
        eq(scene3dScenes.collaboration, false),
        eq(scene3dScenes.revision, expectedRevision),
        receipt ? notExists(getReceipt(receipt.commitId)) : undefined,
      ))
      .returning({ id: scene3dScenes.id })
    const saved = receipt
      ? await writeDbBatch(db, update, [db.insert(scene3dPatchReceipts).values(receipt)])
      : (await update).length > 0
    if (!saved) {
      await db.delete(scene3dSceneLibraryEntries).where(
        eq(scene3dSceneLibraryEntries.operationId, operationId),
      )
      await db.delete(scene3dBlobRefs).where(and(
        eq(scene3dBlobRefs.ownerType, 'scene'),
        eq(scene3dBlobRefs.ownerId, sceneId),
        eq(scene3dBlobRefs.operationId, operationId),
      ))
      await db.delete(scene3dWriteOperations).where(eq(scene3dWriteOperations.id, operationId))
      if (receipt) {
        const [previous] = await getReceipt(receipt.commitId)
        if (previous) return replay(previous, receipt.requestHash)
        const current = await readScene(dramaId, sceneId)
        return current ? stale(reply, current.revision) : notFound(reply, 'scene not found')
      }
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
    app.stageEvents.publish({
      type: 'stage.scene.changed', dramaId, sceneId, revision: updated.revision,
      ...(receipt && { commitId: receipt.commitId }),
    })
    await reapStageBlobs(db, app.storage, previousRefs.map((ref) => ref.blobId))
    if (receipt) return patchSaved(updated.revision)
    reply.header('ETag', sceneETag(updated.revision))
    return sceneResponse({ ...scene, ...updated }, true, requireTenant(request).role !== 'viewer')
  }

  app.put(scenePath, saveScene)
  app.patch(scenePath, saveScene)

  function catalogTarget(change: StageCatalogChange) {
    return and(
      eq(scene3dScenes.name, change.expectedName),
      eq(scene3dScenes.revision, change.expectedRevision),
    )
  }

  app.post(cameraSceneCatalogRoute, async (request, reply) => {
    const parsed = stageCatalogChange.safeParse(request.body)
    if (!parsed.success) return badRequest(reply, 'invalid scene catalog change')
    const { dramaId, userId } = requireTenant(request)
    const { sceneId } = request.params as { sceneId: string }
    const change = parsed.data
    if (change.action === 'delete') return deleteScene(request, reply, change)
    const current = await readRevision(dramaId, sceneId)
    if (!current) return notFound(reply, 'scene not found')
    if (!await request.cameraTurnIsActive?.()) return inactiveTurn(reply)
    // Protocol 4 uses the scene revision as a pointer to the live document version.
    const [row] = await db.update(scene3dScenes).set({
      name: change.name, updatedAt: Date.now(),
      revision: current.legacy ? change.expectedRevision + 1 : change.expectedRevision,
    }).where(and(sceneScope(dramaId, sceneId), canWrite(dramaId, userId), catalogTarget(change))).returning(summaryColumns)
    if (!row) return failedWrite(reply, dramaId, sceneId, userId)
    if (current.legacy) app.stageEvents.publish({ type: 'stage.scene.changed', dramaId, sceneId, revision: row.revision })
    app.events.publish({ type: 'entities.changed', dramaId, kinds: ['stageScenes'], sourceUserId: userId })
    return { scene: sceneToSummary(row) }
  })

  function inactiveTurn(reply: FastifyReply) {
    return reply.code(403).send({ error: { code: 'AGENT_SCOPE_FORBIDDEN', message: 'Camera Studio turn is no longer active' } })
  }

  app.delete(scenePath, (request, reply) => deleteScene(request, reply, undefined))

  async function deleteScene(request: FastifyRequest, reply: FastifyReply, change: Extract<StageCatalogChange, { action: 'delete' }> | undefined) {
    const { dramaId, userId } = requireTenant(request)
    const { sceneId } = request.params as { sceneId: string }
    const previousRefs = await db
      .select({ blobId: scene3dBlobRefs.blobId })
      .from(scene3dBlobRefs)
      .where(and(
        eq(scene3dBlobRefs.ownerType, 'scene'),
        eq(scene3dBlobRefs.ownerId, sceneId),
      ))
    if (change && !await request.cameraTurnIsActive?.()) return inactiveTurn(reply)
    const rows = await db
      .delete(scene3dScenes)
      .where(and(
        sceneScope(dramaId, sceneId),
        canWrite(dramaId, userId),
        change ? catalogTarget(change) : and(isLegacyScene(db), eq(scene3dScenes.collaboration, false)),
      ))
      .returning({ id: scene3dScenes.id })
    if (!rows[0]) {
      if (change) return failedWrite(reply, dramaId, sceneId, userId)
      if (!await readRevision(dramaId, sceneId)) return notFound(reply, 'scene not found')
      return conflict(reply, 'COLLABORATION_ENABLED', 'disable collaboration before deleting this scene')
    }
    app.events.publish({ type: 'entities.changed', dramaId, kinds: change ? ['sets', 'stageScenes'] : ['sets'], sourceUserId: userId })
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
  }
}
