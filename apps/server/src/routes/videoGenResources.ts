import type { FastifyInstance, FastifyReply } from 'fastify'
import { isVideoGenError, VideoGenError } from '../videogen/errors.js'
import { VideoGenResourceService } from '../videogen/resources.js'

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

export function videoGenResourceRoutes(app: FastifyInstance) {
  const createService = () => new VideoGenResourceService({ db: app.db, config: app.videoGen })

  const create = (kind: 'subject' | 'voice') => async (request: unknown, reply: FastifyReply) => {
    const req = request as { params: { dramaId: string }; body: unknown }
    try {
      const resource =
        kind === 'subject'
          ? await createService().createSubject(req.params.dramaId, req.body)
          : await createService().createVoice(req.params.dramaId, req.body)
      return reply.code(201).send({ resource })
    } catch (err) {
      if (isVideoGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  }

  // POST /api/dramas/:dramaId/video-gen/resources/subjects
  app.post('/api/dramas/:dramaId/video-gen/resources/subjects', create('subject'))
  // POST /api/dramas/:dramaId/video-gen/resources/voices
  app.post('/api/dramas/:dramaId/video-gen/resources/voices', create('voice'))

  // GET /api/dramas/:dramaId/video-gen/resources?kind=&characterId=
  app.get('/api/dramas/:dramaId/video-gen/resources', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    const { kind, characterId } = request.query as { kind?: string; characterId?: string }
    try {
      return {
        resources: await createService().list(dramaId, {
          ...(kind !== undefined ? { kind } : {}),
          ...(characterId !== undefined ? { characterId } : {}),
        }),
      }
    } catch (err) {
      if (isVideoGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  // GET /api/dramas/:dramaId/video-gen/resources/:id
  app.get('/api/dramas/:dramaId/video-gen/resources/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    try {
      const resource = await createService().get(dramaId, id)
      if (!resource) {
        return reply.code(404).send({ error: { code: 'RESOURCE_NOT_FOUND', message: 'video resource not found' } })
      }
      return { resource }
    } catch (err) {
      if (isVideoGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  // DELETE /api/dramas/:dramaId/video-gen/resources/:id
  app.delete('/api/dramas/:dramaId/video-gen/resources/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const deleted = await createService().delete(dramaId, id)
    if (!deleted) {
      return reply.code(404).send({ error: { code: 'RESOURCE_NOT_FOUND', message: 'video resource not found' } })
    }
    return reply.code(204).send()
  })
}
