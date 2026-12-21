import { and, eq, inArray } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { imageGenJobs, videoGenJobs } from '../db/schema.js'
import { requireTenant } from '../tenancy.js'

function promptExcerpt(request: unknown): string | null {
  const prompt = (request as { prompt?: unknown } | null)?.prompt
  return typeof prompt === 'string' ? prompt.trim().replace(/\s+/g, ' ').slice(0, 120) || null : null
}

export function generationJobRoutes(app: FastifyInstance) {
  app.get('/api/dramas/:dramaId/generation-jobs/active', async (request, reply) => {
    const { dramaId } = requireTenant(request)
    const { kind } = request.query as { kind?: string }
    const [images, videos] = await Promise.all([
      kind === 'video' ? [] : app.db.select({
        id: imageGenJobs.id,
        status: imageGenJobs.status,
        createdAt: imageGenJobs.createdAt,
        request: imageGenJobs.requestJson,
      }).from(imageGenJobs).where(and(
        eq(imageGenJobs.dramaId, dramaId),
        inArray(imageGenJobs.status, ['queued', 'running', 'finalizing']),
      )),
      app.db.select({
        id: videoGenJobs.id,
        status: videoGenJobs.status,
        createdAt: videoGenJobs.createdAt,
        request: videoGenJobs.requestJson,
      }).from(videoGenJobs).where(and(
        eq(videoGenJobs.dramaId, dramaId),
        inArray(videoGenJobs.status, ['queued', 'preparing_subject', 'submitting_video', 'running', 'finalizing']),
      )),
    ])
    const jobs = [
      ...images.map((job) => ({ ...job, kind: 'image' })),
      ...videos.map((job) => ({ ...job, kind: 'video' })),
    ]
      .sort((left, right) => right.createdAt - left.createdAt || left.id.localeCompare(right.id))
      .map(({ id, kind: jobKind, status, createdAt, request }) => ({
        id, kind: jobKind, status, label: promptExcerpt(request),
        ...(kind === 'video' ? { createdAt } : {}),
      }))
    reply.header('cache-control', 'no-store')
    return { jobs }
  })
}
