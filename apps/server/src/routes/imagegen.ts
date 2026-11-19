import type { FastifyInstance, FastifyReply } from 'fastify'
import { AgentImagePlanner } from '../imagegen/agent-planner.js'
import { ImageGenError, isImageGenError } from '../imagegen/errors.js'
import { resolveAgentLocale } from '@dreamloom/agent-runtime/i18n/locale'
import { ImageGenService } from '../imagegen/service.js'

function errorEnvelope(reply: FastifyReply, err: ImageGenError) {
  switch (err.code) {
    case 'PROVIDER_NOT_CONFIGURED':
      return reply.code(400).send({ error: { code: 'PROVIDER_NOT_CONFIGURED', message: err.message } })
    case 'INVALID_REQUEST':
      return reply.code(400).send({ error: { code: 'INVALID_BODY', message: err.message } })
    default:
      return reply.code(502).send({ error: { code: err.code, message: err.message } })
  }
}

export function imageGenRoutes(app: FastifyInstance) {
  // Provider registries can be replaced by the settings route at runtime, so
  // services must be built per request instead of capturing the boot config.
  const createService = () =>
    new ImageGenService({ db: app.db, storage: app.storage, config: app.imageGen, events: app.events })
  const createPlanner = () =>
    new AgentImagePlanner({
      db: app.db,
      storage: app.storage,
      imageGen: app.imageGen,
      llm: app.agentLlm,
      events: app.events,
    })

  // GET /api/dramas/:dramaId/image-gen/providers
  // Capability advertisement for the UI (same shape as the video-gen route).
  app.get('/api/dramas/:dramaId/image-gen/providers', async () => ({
    providers: [...app.imageGen.providers.values()].map((p) => ({
      id: p.id,
      capabilities: p.capabilities,
    })),
    defaultProvider: app.imageGen.defaultProvider ?? null,
  }))

  // POST /api/dramas/:dramaId/image-gen/jobs
  app.post('/api/dramas/:dramaId/image-gen/jobs', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    try {
      const job = await createService().createJob(dramaId, request.body)
      return { job }
    } catch (err) {
      if (isImageGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  // POST /api/dramas/:dramaId/image-gen/agent-jobs
  // Agent 模式:规划参考图后提交;规划失败自动降级为机械模式,故失败面与 /jobs 相同。
  app.post('/api/dramas/:dramaId/image-gen/agent-jobs', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    try {
      const job = await createPlanner().createAgentJob(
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

  // GET /api/dramas/:dramaId/image-gen/jobs?limit=
  // (registered before /:id — static-vs-param ordering convention)
  app.get('/api/dramas/:dramaId/image-gen/jobs', async (request) => {
    const { dramaId } = request.params as { dramaId: string }
    const { limit } = request.query as { limit?: string }
    const n = Math.min(Math.max(Number(limit) || 20, 1), 100)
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
