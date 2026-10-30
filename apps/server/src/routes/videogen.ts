import type { FastifyInstance, FastifyReply } from 'fastify'
import { isVideoGenError, VideoGenError } from '../videogen/errors.js'
import { VideoGenService } from '../videogen/service.js'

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

  // GET /api/workspaces/:workspaceId/video-gen/providers
  // Capability advertisement for the UI (dialog options are capability-driven).
  app.get('/api/workspaces/:workspaceId/video-gen/providers', async () => ({
    providers: [...app.videoGen.providers.values()].map((p) => ({
      id: p.id,
      capabilities: p.capabilities,
      resources: p.resources !== undefined,
    })),
    defaultProvider: app.videoGen.defaultProvider ?? null,
  }))

  // POST /api/workspaces/:workspaceId/video-gen/jobs
  app.post('/api/workspaces/:workspaceId/video-gen/jobs', async (request, reply) => {
    const { workspaceId } = request.params as { workspaceId: string }
    try {
      const job = await createService().createJob(workspaceId, request.body)
      return { job }
    } catch (err) {
      if (isVideoGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  // GET /api/workspaces/:workspaceId/video-gen/jobs?limit=
  // (registered before /:id — static-vs-param ordering convention)
  app.get('/api/workspaces/:workspaceId/video-gen/jobs', async (request) => {
    const { workspaceId } = request.params as { workspaceId: string }
    const { limit } = request.query as { limit?: string }
    const n = Math.min(Math.max(Number(limit) || 20, 1), 100)
    return { jobs: await createService().listJobs(workspaceId, n) }
  })

  // GET /api/workspaces/:workspaceId/video-gen/jobs/:id
  app.get('/api/workspaces/:workspaceId/video-gen/jobs/:id', async (request, reply) => {
    const { workspaceId, id } = request.params as { workspaceId: string; id: string }
    const job = await createService().getJob(workspaceId, id)
    if (!job) return reply.code(404).send({ error: { code: 'JOB_NOT_FOUND', message: 'video generation job not found' } })
    return { job }
  })
}
