import type { FastifyInstance, FastifyReply } from 'fastify'
import { and, eq, inArray } from 'drizzle-orm'
import { isVideoGenError, VideoGenError } from '../videogen/errors.js'
import { AgentVideoPlanner } from '../videogen/agent-planner.js'
import { resolveAgentLocale } from '@dreamloom/agent-runtime/i18n/locale'
import { proModelForProvider } from '../videogen/models.js'
import { VideoGenService } from '../videogen/service.js'
import { assets, videoGenJobs } from '../db/schema.js'
import { storeAsset, videoPreviewFrameAssetId } from '../storage/assets.js'
import { createAssetReaper } from '../storage/reap.js'
import { extractPreviewFrames, MAX_PREVIEW_FRAMES, previewFramePositions } from '../videogen/frames.js'
import { requireTenant } from '../tenancy.js'
import { catalogEntry, mediaSupplier } from '../settings/types.js'

function errorEnvelope(reply: FastifyReply, err: VideoGenError) {
  switch (err.code) {
    case 'PROVIDER_NOT_CONFIGURED':
      return reply.code(400).send({ error: { code: 'PROVIDER_NOT_CONFIGURED', message: err.message } })
    case 'INVALID_REQUEST':
      return reply.code(400).send({ error: { code: 'INVALID_BODY', message: err.message } })
    default:
      return reply.code(502).send({ error: { code: err.code, message: err.message } })
  }
}

export function videoGenRoutes(app: FastifyInstance) {
  // Rebuilt per request so settings changes take effect without a restart.
  const createService = () =>
    new VideoGenService({ db: app.db, storage: app.storage, config: app.videoGen })
  const reap = createAssetReaper(app.db, app.storage)
  const pendingPreviews = new Map<string, Promise<string[]>>()

  async function loadPreviewFrames(dramaId: string, videoAssetId: string, count: number): Promise<string[]> {
    const samples = previewFramePositions(count).map((position) => ({
      position, id: videoPreviewFrameAssetId(videoAssetId, position),
    }))
    const cached = await app.db.select({ id: assets.id }).from(assets).where(and(
      eq(assets.dramaId, dramaId), eq(assets.sourceVideoAssetId, videoAssetId),
      inArray(assets.id, samples.map(({ id }) => id)),
    ))
    const available = new Set(cached.map(({ id }) => id))
    const missing = samples.filter(({ id }) => !available.has(id))
    if (missing.length) {
      const video = await app.storage.get(videoAssetId)
      if (video) {
        const extract = app.videoGen.previewFrameExtractor ?? extractPreviewFrames
        const frames = await extract(video, missing.map(({ position }) => position)).catch(() => [])
        for (const [index, { id }] of missing.entries()) {
          const frame = frames[index]
          if (!frame) continue
          try {
            await storeAsset(app, {
              dramaId, assetId: id, type: 'video_preview_frame', sourceVideoAssetId: videoAssetId,
              buffer: frame, mimeType: 'image/jpeg',
            })
            available.add(id)
          } catch (error) {
            const [source] = await app.db.select({ id: assets.id }).from(assets).where(eq(assets.id, videoAssetId))
            if (source) throw error
            const [savedFrame] = await app.db.select({ id: assets.id }).from(assets).where(eq(assets.id, id))
            if (!savedFrame) await app.storage.delete(id).catch(() => {})
            return []
          }
        }
      }
    }
    return samples.flatMap(({ id }) => available.has(id) ? [id] : [])
  }

  // GET /api/dramas/:dramaId/video-gen/providers
  // Capability advertisement for the UI (dialog options are capability-driven).
  app.get('/api/dramas/:dramaId/video-gen/providers', async (_request, reply) => reply.header('cache-control', 'no-store').send({
    providers: [...app.videoGen.providers.values()].map((p) => {
      const entry = catalogEntry('videoGen', p.id)
      const proModel = p.models ? p.proModel : proModelForProvider(p.id)
      const standardCaps = p.capabilitiesFor?.(p.defaultModel) ?? p.capabilities
      const proCaps =
        proModel !== undefined ? (p.capabilitiesFor?.(proModel) ?? p.capabilities) : p.capabilities
      return {
        id: p.id,
        label: entry?.label ?? p.id,
        ...(entry ? { supplier: mediaSupplier(entry) } : {}),
        capabilities: standardCaps,
        resources: p.resources !== undefined,
        ...(p.modelAliases ? { modelAliases: p.modelAliases } : {}),
        ...(p.models ? {
          defaultModel: p.defaultModel ?? null,
          models: p.models.map((model) => ({
            ...model,
            capabilities: p.capabilitiesFor?.(model.id) ?? p.capabilities,
          })),
        } : {}),
        // Standard/Pro 各自携带能力,UI 只按所选模型决定选项可用性。
        modelModes: [
          {
            id: 'standard',
            label: 'Standard',
            model: p.defaultModel ?? null,
            available: true,
            capabilities: standardCaps,
          },
          {
            id: 'pro',
            label: 'Pro',
            model: proModel ?? null,
            available: proModel !== undefined,
            capabilities: proCaps,
          },
        ],
      }
    }),
    defaultProvider: app.videoGen.defaultProvider ?? null,
  }))

  app.post('/api/dramas/:dramaId/video-gen/preflight', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    try {
      await createService().preflight(dramaId, request.body)
      return { ready: true }
    } catch (err) {
      if (isVideoGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  // POST /api/dramas/:dramaId/video-gen/jobs
  app.post('/api/dramas/:dramaId/video-gen/jobs', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    try {
      const job = await createService().createJob(dramaId, request.body)
      return { job }
    } catch (err) {
      if (isVideoGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  // POST /api/dramas/:dramaId/video-gen/agent-jobs
  // 动态参考/自适应画幅规划;完整普通创建 body 由 planner 透传给同一 service。
  app.post('/api/dramas/:dramaId/video-gen/agent-jobs', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    try {
      const planner = new AgentVideoPlanner({
        db: app.db,
        storage: app.storage,
        videoGen: app.videoGen,
        llm: app.agentLlm,
      })
      const job = await planner.createAgentJob(
        dramaId,
        request.body,
        resolveAgentLocale(request.headers['accept-language']),
      )
      return { job }
    } catch (err) {
      if (isVideoGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  // GET /api/dramas/:dramaId/video-gen/jobs?limit=
  // (registered before /:id — static-vs-param ordering convention)
  app.get('/api/dramas/:dramaId/video-gen/jobs', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const { limit } = request.query as { limit?: string }
    const n = Math.min(Math.max(Number(limit) || 20, 1), 100)
    return { jobs: await createService().listJobs(dramaId, n) }
  })

  app.get('/api/dramas/:dramaId/video-gen/roll-previews', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const { include } = request.query as { include?: string }
    return { previews: await createService().listRollPreviews(dramaId, { includeHistory: include === 'history' }) }
  })

  app.get('/api/dramas/:dramaId/video-gen/preview-frames/:videoAssetId', { exposeHeadRoute: false }, async (request, reply) => {
    const { dramaId, videoAssetId } = request.params as { dramaId: string; videoAssetId: string }
    const count = Number((request.query as { count?: string }).count)
    if (!Number.isInteger(count) || count < 1 || count > MAX_PREVIEW_FRAMES) {
      return reply.code(400).send({ error: { code: 'INVALID_COUNT', message: 'preview frame count must be between 1 and 6' } })
    }
    const [source] = await app.db.select({ id: assets.id }).from(assets).where(and(
      eq(assets.dramaId, dramaId), eq(assets.id, videoAssetId),
      inArray(assets.type, ['shot_video', 'production_video']),
    ))
    if (!source) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'source video not found' } })
    const key = `${videoAssetId}:${count}`
    let pending = pendingPreviews.get(key)
    if (!pending) {
      pending = loadPreviewFrames(dramaId, videoAssetId, count).finally(() => pendingPreviews.delete(key))
      pendingPreviews.set(key, pending)
    }
    reply.header('cache-control', 'no-store')
    return { frameAssetIds: await pending }
  })

  app.delete('/api/dramas/:dramaId/video-gen/jobs/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const scope = and(eq(videoGenJobs.dramaId, dramaId), eq(videoGenJobs.id, id))
    const [deleted] = await app.db.delete(videoGenJobs).where(and(scope, eq(videoGenJobs.status, 'succeeded')))
      .returning({ assetIds: videoGenJobs.assetIdsJson, lastFrameAssetId: videoGenJobs.lastFrameAssetId })
    if (!deleted) {
      const [existing] = await app.db.select({ id: videoGenJobs.id }).from(videoGenJobs).where(scope)
      if (existing) {
        return reply.code(409).send({ error: { code: 'JOB_NOT_SUCCEEDED', message: 'only completed video versions can be deleted' } })
      }
      return reply.code(404).send({ error: { code: 'JOB_NOT_FOUND', message: 'video generation job not found' } })
    }
    const outputs: unknown[] = Array.isArray(deleted.assetIds) ? deleted.assetIds : []
    for (const assetId of new Set([...outputs, deleted.lastFrameAssetId])) {
      if (typeof assetId === 'string') await reap(assetId, dramaId)
    }
    app.events.publish({
      type: 'entities.changed', dramaId, kinds: ['assets'], sourceUserId: requireTenant(request).userId,
    })
    return reply.code(204).send()
  })

  // GET /api/dramas/:dramaId/video-gen/jobs/:id
  app.get('/api/dramas/:dramaId/video-gen/jobs/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const job = await createService().getJob(dramaId, id)
    if (!job) return reply.code(404).send({ error: { code: 'JOB_NOT_FOUND', message: 'video generation job not found' } })
    return { job }
  })
}
