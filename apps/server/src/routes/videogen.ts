import type { FastifyInstance, FastifyReply } from 'fastify'
import { isVideoGenError, VideoGenError } from '../videogen/errors.js'
import { AgentVideoPlanner } from '../videogen/agent-planner.js'
import { resolveAgentLocale } from '@dreamloom/agent-runtime/i18n/locale'
import { proModelForProvider, VideoGenService } from '../videogen/service.js'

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

  // GET /api/dramas/:dramaId/video-gen/providers
  // Capability advertisement for the UI (dialog options are capability-driven).
  app.get('/api/dramas/:dramaId/video-gen/providers', async () => ({
    providers: [...app.videoGen.providers.values()].map((p) => {
      const proModel = proModelForProvider(p.id)
      const standardCaps = p.capabilitiesFor?.(p.defaultModel) ?? p.capabilities
      const proCaps =
        proModel !== undefined ? (p.capabilitiesFor?.(proModel) ?? p.capabilities) : p.capabilities
      return {
        id: p.id,
        capabilities: standardCaps,
        resources: p.resources !== undefined,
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

  // GET /api/dramas/:dramaId/video-gen/jobs/:id
  app.get('/api/dramas/:dramaId/video-gen/jobs/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const job = await createService().getJob(dramaId, id)
    if (!job) return reply.code(404).send({ error: { code: 'JOB_NOT_FOUND', message: 'video generation job not found' } })
    return { job }
  })
}
