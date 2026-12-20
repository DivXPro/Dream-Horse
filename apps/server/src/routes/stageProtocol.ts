import type { SQL } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  decodeImportRequest, encodeGeometryReply, geometryMime, importMime,
  maxTransactionChunkBytes, maxTransactionChunkEdits, maxTransactionChunks,
  maxTransactionEdits, sharedCapabilities,
  type SharedRequest,
} from '@dreamerbird/workbench/collaboration'
import { createStageManager, StageError } from '../stage/authority/manager.js'
import type { SceneRow } from '../stage/authority/store.js'
import { requireTenant, stageProtocolRoute, stageSceneRoute, stageSessionRoute } from '../tenancy.js'

const viewerKinds = new Set(['snapshot', 'inspect', 'presence', 'receipt', 'leave'])
const revision = z.number().int().safe().nonnegative()
const restoreBody = z.object({ revision }).strict()
const emptyBody = z.object({}).strict().optional()
const session = z.string().min(1).max(128)
const sessionBody = z.object({ resume: session.optional() }).strict().optional()
const maxDelegationResources = maxTransactionEdits * 4
const delegationBody = z.object({
  history: z.literal('issuer').optional(),
  confirmation: z.object({
    sceneId: z.string().min(1).max(128), base: revision,
    target: z.union([z.literal('scene:Scene'), z.string().regex(/^(model|animation|pose)-[a-f0-9]{64}$/)]),
  }).strict().optional(),
  operations: z.array(z.string().refine(name => Object.hasOwn(sharedCapabilities, name))).min(1).max(1024),
  resources: z.array(z.string().regex(/\S/).max(1024)).min(1).max(maxDelegationResources),
  maxEdits: z.number().int().min(1).max(maxTransactionEdits),
  ttlMs: z.number().int().min(1_000).max(300_000),
}).strict()
const edit = z.object({
  uid: z.string(),
  source: z.string(),
  upload: z.instanceof(Uint8Array).optional(),
  blobId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict()
const transactionId = z.string().regex(/^[A-Za-z0-9_-]{8,96}$/)
const transactionBegin = z.object({
  id: transactionId,
  totalEdits: z.number().int().min(1).max(maxTransactionEdits),
  totalChunks: z.number().int().min(1).max(maxTransactionChunks),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
}).strict()
const transactionChunk = z.object({
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  edits: z.array(z.object({
    uid: z.string().min(1).max(256),
    source: z.string().min(1).max(maxTransactionChunkBytes),
    blobId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  }).strict()).min(1).max(maxTransactionChunkEdits),
}).strict()
const intent = z.union([
  z.object({ kind: z.literal('edit'), edits: z.array(edit) }).strict(),
  z.object({ kind: z.enum(['undo', 'redo']) }).strict(),
])
// Validate the transport boundary only. Command semantics, limits, lease
// ownership and receipt replay are checked by the SDK's authority.
const envelope = z.object({
  protocol: z.literal(4).optional(),
  sessionId: session.optional(),
  geometry: z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(1024).optional(),
  request: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('snapshot'), binary: z.boolean().optional(),
      since: z.object({ scene: z.string(), incarnation: z.string(), revision }).strict().optional(),
    }).strict(),
    z.object({ kind: z.literal('inspect') }).strict(),
    z.object({ kind: z.literal('leave') }).strict(),
    z.object({ kind: z.literal('presence'), selection: z.array(z.string()), action: z.string() }).strict(),
    z.object({ kind: z.literal('receipt'), requestId: z.string() }).strict(),
    z.object({ kind: z.enum(['acquire', 'preflight']), intent, base: revision, incarnation: z.string() }).strict(),
    z.object({ kind: z.enum(['renew', 'release']), id: z.string(), fence: revision }).strict(),
    z.object({
      kind: z.literal('commit'), id: z.string(), fence: revision, requestId: z.string(), edits: z.array(edit).optional(),
    }).strict(),
  ]),
}).strict()

function parseEnvelope(request: FastifyRequest) {
  const header = request.headers['x-scene-client']
  try {
    let body: unknown = Buffer.isBuffer(request.body) ? decodeImportRequest(request.body) : request.body
    let staged: string | undefined
    if (body && typeof body === 'object' && 'request' in body) {
      const rawRequest = (body as { request?: unknown }).request
      if (rawRequest && typeof rawRequest === 'object' && 'staged' in rawRequest) {
        const value = (rawRequest as { staged?: unknown }).staged
        if (typeof value !== 'string' || !transactionId.safeParse(value).success) return
        staged = value
        const { staged: _staged, ...rest } = rawRequest as Record<string, unknown>
        body = { ...body, request: rest }
      }
    }
    const parsed = envelope.safeParse(body)
    if (!parsed.success) return
    const { sessionId, geometry, request: command } = parsed.data
    if (header !== undefined && sessionId !== undefined && header !== sessionId) return
    const id = session.safeParse(sessionId ?? header)
    if (!id.success || (geometry && command.kind !== 'snapshot')) return
    if (command.kind === 'snapshot') command.binary = geometry !== undefined
    // Optional fields present on the wire cannot be undefined in JSON.
    return { sessionId: id.data, geometry, command: command as SharedRequest, staged }
  } catch {
    return
  }
}

function reject(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } })
}

export function stageProtocolRoutes(
  app: FastifyInstance,
  readScene: (dramaId: string, sceneId: string) => Promise<SceneRow | undefined>,
  canWrite: (dramaId: string, userId: string) => SQL,
) {
  const manager = createStageManager(app.db, ({ dramaId, id, revision }) => {
    app.stageEvents.publish({ type: 'stage.scene.changed', dramaId, sceneId: id, revision })
  }, app.storage)
  app.addContentTypeParser(importMime, { parseAs: 'buffer' }, (_request, body, done) => done(null, body))

  type Action = 'sessions' | 'protocol' | 'preflight' | 'activate' | 'versions' | 'restore' | 'rollback'
    | 'capabilities' | 'health' | 'delegate' | 'revoke'

  function handle(action: Action) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      reply.header('Cache-Control', 'no-store')
      const { dramaId, userId, principal, role } = requireTenant(request)
      const { sceneId } = request.params as { sceneId: string }
      if (principal.actorType !== 'user' || app.principalDelegation.getStore() || dramaId === 'global') {
        return reject(reply, 403, 'FORBIDDEN', 'scene membership is required')
      }
      const canEdit = role !== 'viewer'
      const scene = await readScene(dramaId, sceneId)
      if (!scene) return reject(reply, 404, 'NOT_FOUND', 'scene not found')
      const auth = { userId, canWrite: canWrite(dramaId, userId) }
      try {
        if (action === 'protocol') {
          const input = parseEnvelope(request)
          if (!input) return reject(reply, 400, 'BAD_REQUEST', 'invalid collaboration request')
          const { sessionId, command, geometry, staged } = input
          if (!canEdit && !viewerKinds.has(command.kind)) {
            return reject(reply, 403, 'DRAMA_WRITE_FORBIDDEN', 'drama editor role is required')
          }
          const result = await manager.protocol(
            scene, userId, canEdit, sessionId, command,
            canEdit ? auth : undefined, staged,
          )
          if (geometry && result.ok) {
            const frame = encodeGeometryReply(result, geometry)
            if (frame) return reply.type(geometryMime).send(Buffer.from(frame))
          }
          return result
        }
        if (action === 'sessions') {
          const body = sessionBody.safeParse(request.body)
          if (!body.success) return reject(reply, 400, 'BAD_REQUEST', 'invalid session request')
          return await manager.session(scene, userId, canEdit, body.data?.resume)
        }
        if (action === 'delegate') {
          if (!canEdit) return reject(reply, 403, 'DRAMA_WRITE_FORBIDDEN', 'drama editor role is required')
          const body = delegationBody.safeParse(request.body)
          if (!body.success) return reject(reply, 400, 'BAD_REQUEST', 'invalid delegation')
          return await manager.delegate(scene, userId, body.data)
        }
        if (action !== 'restore' && !emptyBody.safeParse(request.body).success) {
          return reject(reply, 400, 'BAD_REQUEST', 'unexpected request fields')
        }
        if (action === 'capabilities') return await manager.capabilities(scene, userId, canEdit)
        if (action === 'health') return await manager.health(scene)
        if (action === 'revoke') {
          const { id } = request.params as { id: string }
          return await manager.revoke(scene, userId, id)
        }
        if (action === 'versions') return await manager.versions(scene)
        if (action === 'preflight') return await manager.preflight(scene)

        const match = request.headers['if-match']
        if (!match) return reject(reply, 428, 'PRECONDITION_REQUIRED', 'If-Match is required')
        if (match !== `"${scene.revision}"`) {
          reply.header('ETag', `"${scene.revision}"`)
          return reject(reply, 412, 'REVISION_CONFLICT', 'scene was modified elsewhere')
        }
        if (action === 'activate') return await manager.activate(scene, auth)
        if (action === 'rollback') return await manager.rollback(scene, auth)
        const body = restoreBody.safeParse(request.body)
        if (!body.success) return reject(reply, 400, 'BAD_REQUEST', 'a version revision is required')
        return await manager.restore(scene, body.data.revision, auth)
      } catch (error) {
        if (error instanceof StageError) return reject(reply, error.statusCode, 'STAGE_AUTHORITY', error.message)
        throw error
      }
    }
  }

  function transactionHandle(action: 'begin' | 'chunk' | 'status' | 'cancel') {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      reply.header('Cache-Control', 'no-store')
      const { dramaId, userId, principal, role } = requireTenant(request)
      const { sceneId } = request.params as { sceneId: string }
      if (principal.actorType !== 'user' || app.principalDelegation.getStore() || dramaId === 'global') {
        return reject(reply, 403, 'FORBIDDEN', 'scene membership is required')
      }
      if (role === 'viewer') {
        return reject(reply, 403, 'DRAMA_WRITE_FORBIDDEN', 'drama editor role is required')
      }
      const header = request.headers['x-scene-client']
      const parsedSession = session.safeParse(
        Array.isArray(header) ? header[0] : header,
      )
      if (!parsedSession.success)
        return reject(reply, 400, 'BAD_REQUEST', 'invalid scene session header')
      const scene = await readScene(dramaId, sceneId)
      if (!scene) return reject(reply, 404, 'NOT_FOUND', 'scene not found')
      try {
        if (action === 'begin') {
          const body = transactionBegin.safeParse(request.body)
          if (!body.success)
            return reject(reply, 400, 'BAD_REQUEST', 'invalid transaction manifest')
          return await manager.stageBegin(scene, userId, parsedSession.data, body.data)
        }
        const { id } = request.params as { id: string }
        if (!transactionId.safeParse(id).success)
          return reject(reply, 400, 'BAD_REQUEST', 'invalid transaction id')
        if (action === 'status')
          return manager.stageStatus(scene, userId, parsedSession.data, id)
        if (action === 'cancel')
          return manager.stageCancel(scene, userId, parsedSession.data, id)
        const { index: rawIndex } = request.params as { index: string }
        const index = Number(rawIndex)
        if (!Number.isSafeInteger(index) || index < 0)
          return reject(reply, 400, 'BAD_REQUEST', 'invalid chunk index')
        const body = transactionChunk.safeParse(request.body)
        if (!body.success)
          return reject(reply, 400, 'BAD_REQUEST', 'invalid transaction chunk')
        return manager.stageChunk(
          scene, userId, parsedSession.data, id, index, body.data,
        )
      } catch (error) {
        if (error instanceof StageError)
          return reject(reply, error.statusCode, 'STAGE_AUTHORITY', error.message)
        throw error
      }
    }
  }

  app.get(`${stageSceneRoute}/capabilities`, handle('capabilities'))
  app.get(`${stageSceneRoute}/assets/health`, handle('health'))
  app.post(`${stageSceneRoute}/delegations`, handle('delegate'))
  app.delete(`${stageSceneRoute}/delegations/:id`, handle('revoke'))
  app.post(stageSessionRoute, handle('sessions'))
  app.post(stageProtocolRoute, { bodyLimit: 8 * 1024 * 1024 }, handle('protocol'))
  app.post(`${stageSceneRoute}/transactions`, { bodyLimit: 16 * 1024 }, transactionHandle('begin'))
  app.put(
    `${stageSceneRoute}/transactions/:id/chunks/:index`,
    { bodyLimit: maxTransactionChunkBytes + 256 * 1024 },
    transactionHandle('chunk'),
  )
  app.get(`${stageSceneRoute}/transactions/:id`, transactionHandle('status'))
  app.delete(`${stageSceneRoute}/transactions/:id`, transactionHandle('cancel'))
  app.post(`${stageSceneRoute}/preflight`, handle('preflight'))
  app.post(`${stageSceneRoute}/activate`, handle('activate'))
  app.get(`${stageSceneRoute}/versions`, handle('versions'))
  app.post(`${stageSceneRoute}/restore`, handle('restore'))
  app.post(`${stageSceneRoute}/rollback`, handle('rollback'))
  return manager.prepareImport
}
