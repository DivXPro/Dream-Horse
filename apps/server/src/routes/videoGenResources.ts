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
  const createService = () => new VideoGenResourceService({ db: app.db, storage: app.storage, config: app.videoGen })

  app.get('/api/dramas/:dramaId/video-gen/providers/:provider/preset-voices', async (request, reply) => {
    const { dramaId, provider } = request.params as { dramaId: string; provider: string }
    const query = request.query as { pageNum?: string; pageSize?: string }
    const pageNum = Number(query.pageNum ?? 1)
    const pageSize = Number(query.pageSize ?? 20)
    if (!Number.isInteger(pageNum) || pageNum < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      return reply.code(400).send({ error: { code: 'INVALID_BODY', message: 'pageNum/pageSize must be positive integers; pageSize <= 100' } })
    }
    try {
      return await createService().listPresetVoices(provider, { pageNum, pageSize })
    } catch (err) {
      if (isVideoGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  app.post('/api/dramas/:dramaId/video-gen/providers/:provider/preset-voices/select', async (request, reply) => {
    const { dramaId, provider } = request.params as { dramaId: string; provider: string }
    try {
      const resource = await createService().selectPresetVoice(dramaId, provider, request.body)
      return reply.code(201).send({ resource })
    } catch (err) {
      if (isVideoGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  app.post('/api/dramas/:dramaId/video-gen/resources/:id/bind', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const characterId = (request.body as { characterId?: unknown } | null)?.characterId
    if (typeof characterId !== 'string' || !characterId) {
      return reply.code(400).send({ error: { code: 'INVALID_BODY', message: 'characterId is required' } })
    }
    try {
      await createService().bindVoice(dramaId, characterId, id)
      return { resource: await createService().get(dramaId, id) }
    } catch (err) {
      if (isVideoGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

  app.delete('/api/dramas/:dramaId/video-gen/resources/:id/bind', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const characterId = (request.query as { characterId?: unknown } | null)?.characterId
    if (typeof characterId !== 'string' || !characterId) {
      return reply.code(400).send({ error: { code: 'INVALID_BODY', message: 'characterId is required' } })
    }
    try {
      await createService().unbindVoice(dramaId, characterId, id)
      return reply.code(204).send()
    } catch (err) {
      if (isVideoGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })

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

  // GET /api/dramas/:dramaId/video-gen/subjects/status?characterId=&provider=
  // 角色界面按需派生主体状态(不创建持久化记录)。
  app.get('/api/dramas/:dramaId/video-gen/subjects/status', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    const { characterId, provider } = request.query as { characterId?: string; provider?: string }
    if (typeof characterId !== 'string' || characterId.length === 0) {
      return reply.code(400).send({ error: { code: 'INVALID_QUERY', message: 'characterId is required' } })
    }
    try {
      return {
        status: await createService().characterSubjectState(dramaId, {
          characterId,
          ...(provider ? { providerId: provider } : {}),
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

  // POST /api/dramas/:dramaId/video-gen/resources/:id/retry
  app.post('/api/dramas/:dramaId/video-gen/resources/:id/retry', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    try {
      const resource = await createService().retry(dramaId, id)
      if (!resource) {
        return reply.code(404).send({ error: { code: 'RESOURCE_NOT_FOUND', message: 'video resource not found' } })
      }
      return { resource }
    } catch (err) {
      if (isVideoGenError(err)) return errorEnvelope(reply, err)
      throw err
    }
  })
}
