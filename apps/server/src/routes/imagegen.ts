import type { FastifyInstance, FastifyReply } from 'fastify'
import { replaceEntityImageCommand } from '@dreamloom/script-core'
import { z } from 'zod'
import { storyboardImageJobsRoute } from '../agent/delegated-routes.js'
import { AgentImagePlanner } from '../imagegen/agent-planner.js'
import { prepareCharacterLookReferences } from '../imagegen/character-look-references.js'
import { createCharacterLookJob } from '../imagegen/character-look.js'
import { createEntityImageJob } from '../imagegen/entity-image.js'
import { ImageGenError, isImageGenError } from '../imagegen/errors.js'
import { hasEntityImageVersion, listEntityImageVersions } from '../imagegen/history.js'
import { listRecentImageEditReferences } from '../imagegen/recent-edit-references.js'
import { resolveAgentLocale } from '@dreamloom/agent-runtime/i18n/locale'
import { replaceEntityImage } from '../imagegen/replace-entity-image.js'
import { ImageGenService } from '../imagegen/service.js'
import { requireTenant } from '../tenancy.js'
import { catalogEntry, mediaSupplier } from '../settings/types.js'

const characterLookReferencesBody = z.object({ characterIds: z.array(z.string()).max(100) }).strict()

function errorEnvelope(reply: FastifyReply, err: ImageGenError) {
  switch (err.code) {
    case 'PROVIDER_NOT_CONFIGURED':
      return reply.code(400).send({ error: { code: 'PROVIDER_NOT_CONFIGURED', message: err.message } })
    case 'VERSION_NOT_FOUND':
      return reply.code(404).send({ error: { code: err.code, message: err.message } })
    case 'REFERENCE_REQUIRED':
      return reply.code(400).send({ error: { code: err.code, message: err.message } })
    case 'REFERENCE_IN_PROGRESS':
    case 'REFERENCE_CHANGED':
      return reply.code(409).send({ error: { code: err.code, message: err.message, blockingJobId: err.blockingJobId } })
    case 'INVALID_REQUEST':
      return reply.code(400).send({ error: { code: 'INVALID_BODY', message: err.message } })
    default:
      return reply.code(502).send({ error: { code: err.code, message: err.message } })
  }
}

export function imageGenRoutes(app: FastifyInstance) {
  // Provider registries can be replaced by the settings route at runtime, so
  // services must be built per request instead of capturing the boot config.
  const createService = (userId?: string) =>
    new ImageGenService({
      db: app.db, storage: app.storage, config: app.imageGen, events: app.events,
      ...(userId !== undefined ? { userId } : {}),
    })
  const createPlanner = (userId: string) =>
    new AgentImagePlanner({
      db: app.db,
      storage: app.storage,
      imageGen: app.imageGen,
      llm: app.agentLlm,
      events: app.events,
      userId,
    })

  // GET /api/dramas/:dramaId/image-gen/providers
  // Capability advertisement for the UI (same shape as the video-gen route).
  app.get('/api/dramas/:dramaId/image-gen/providers', async (_request, reply) => reply.header('cache-control', 'no-store').send({
    providers: [...app.imageGen.providers.values()].map((provider) => {
      const entry = catalogEntry('imageGen', provider.id)
      return {
        id: provider.id,
        ...(entry ? { label: entry.label, supplier: mediaSupplier(entry) } : {}),
        ...(provider.models ? {
          models: provider.models.map((model) => ({
            ...model,
            capabilities: provider.capabilitiesFor?.(model.id) ?? provider.capabilities,
          })),
          defaultModel: provider.defaultModel ?? null,
        } : {}),
        capabilities: provider.capabilitiesFor?.(provider.defaultModel) ?? provider.capabilities,
      }
    }),
    defaultProvider: app.imageGen.defaultProvider ?? null,
    ...(app.imageGen.modelDefaults && Object.keys(app.imageGen.modelDefaults).length
      ? { modelDefaults: app.imageGen.modelDefaults } : {}),
  }))

  // POST /api/dramas/:dramaId/image-gen/jobs
  app.post('/api/dramas/:dramaId/image-gen/jobs', async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    try {
      const job = await createService(userId).createJob(dramaId, request.body)
      return { job }
    } catch (err) {
      if (isImageGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  app.post(storyboardImageJobsRoute, async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    const { sessionId } = request.params as { sessionId: string }
    try {
      const job = await createService(userId).createJob(dramaId, request.body, {
        attachmentScope: { userId, sessionId },
      })
      return { job }
    } catch (err) {
      if (isImageGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  app.post('/api/dramas/:dramaId/image-gen/character-look-jobs', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    try {
      const job = await createCharacterLookJob(app.db, createService(), dramaId, request.body)
      return { job }
    } catch (err) {
      if (isImageGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  app.post('/api/dramas/:dramaId/image-gen/character-look-references', async (request, reply) => {
    const { dramaId } = requireTenant(request)
    const parsed = characterLookReferencesBody.safeParse(request.body)
    if (!parsed.success) return errorEnvelope(reply, new ImageGenError('INVALID_REQUEST', parsed.error.issues[0]!.message))
    return prepareCharacterLookReferences(app, dramaId, parsed.data.characterIds)
  })

  app.post('/api/dramas/:dramaId/image-gen/entity-image-jobs', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    try {
      return { job: await createEntityImageJob(app.db, createService(), dramaId, request.body) }
    } catch (err) {
      if (isImageGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  app.put('/api/dramas/:dramaId/image-gen/entity-image', async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    try {
      return await replaceEntityImage(
        { db: app.db, storage: app.storage, events: app.events, sourceUserId: userId },
        dramaId,
        request.body,
      )
    } catch (err) {
      if (isImageGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  const historyPath = '/api/dramas/:dramaId/image-gen/entity-image-history'
  app.get(historyPath, async (request, reply) => {
    const { dramaId } = requireTenant(request)
    const { kind, entityId } = request.query as { kind?: string; entityId?: unknown }
    if (kind !== 'character' && kind !== 'set' && kind !== 'prop') {
      return reply.code(400).send({ error: { code: 'INVALID_KIND', message: 'kind must be character, set or prop' } })
    }
    const filter = replaceEntityImageCommand.shape.entityId.optional().safeParse(entityId)
    if (!filter.success) {
      return reply.code(400).send({ error: { code: 'INVALID_ENTITY_ID', message: 'entityId must be a string of 1 to 100 characters' } })
    }
    reply.header('cache-control', 'no-store')
    return { versions: await listEntityImageVersions(app.db, dramaId, kind, filter.data) }
  })

  app.put(historyPath, async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    const parsed = replaceEntityImageCommand.safeParse(request.body)
    if (!parsed.success) return errorEnvelope(reply, new ImageGenError('INVALID_REQUEST', parsed.error.issues[0]!.message))
    if (!await hasEntityImageVersion(app.db, dramaId, parsed.data)) {
      return reply.code(404).send({ error: { code: 'VERSION_NOT_FOUND', message: 'Image version not found for this slot.' } })
    }
    try {
      return await replaceEntityImage(
        { db: app.db, storage: app.storage, events: app.events, sourceUserId: userId }, dramaId, parsed.data, 'history',
      )
    } catch (err) {
      if (isImageGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  // POST /api/dramas/:dramaId/image-gen/agent-jobs
  // Agent 模式:规划参考图后提交;规划失败自动降级为机械模式,故失败面与 /jobs 相同。
  app.post('/api/dramas/:dramaId/image-gen/agent-jobs', async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    try {
      const job = await createPlanner(userId).createAgentJob(
        dramaId,
        request.body,
        resolveAgentLocale(request.headers['accept-language']),
      )
      return { job }
    } catch (err) {
      if (isImageGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  app.get('/api/dramas/:dramaId/image-gen/recent-edit-references', async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    reply.header('cache-control', 'no-store')
    return { references: await listRecentImageEditReferences(app.db, dramaId, userId) }
  })

  // GET /api/dramas/:dramaId/image-gen/jobs?limit=
  // (registered before /:id — static-vs-param ordering convention)
  app.get('/api/dramas/:dramaId/image-gen/jobs', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    const { limit, snapshot } = request.query as { limit?: string; snapshot?: string }
    const n = Math.min(Math.max(Number(limit) || 20, 1), 100)
    if (snapshot === '1') {
      reply.header('cache-control', 'no-store')
      return { jobs: await createService().snapshotJobs(dramaId, n) }
    }
    return { jobs: await createService().listJobs(dramaId, n) }
  })

  // GET /api/dramas/:dramaId/image-gen/jobs/:id
  app.get('/api/dramas/:dramaId/image-gen/jobs/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const job = await createService().getJob(dramaId, id)
    if (!job) return reply.code(404).send({ error: { code: 'JOB_NOT_FOUND', message: 'image generation job not found' } })
    return { job }
  })
}
