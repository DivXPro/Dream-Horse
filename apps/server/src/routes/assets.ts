import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { and, eq } from 'drizzle-orm'
import { assets } from '../db/schema.js'
import { assetIsReferenced } from '../storage/reap.js'
import {
  ASSET_TYPES,
  isAssetType,
  REFERENCE_AUDIO_MAX_BYTES,
  storeAsset,
} from '../storage/assets.js'
import { requireTenant } from '../tenancy.js'

function badRequest(reply: FastifyReply, code: string, message: string) {
  return reply.code(400).send({ error: { code, message } })
}

function notFound(reply: FastifyReply, message: string) {
  return reply.code(404).send({ error: { code: 'NOT_FOUND', message } })
}

function conflict(reply: FastifyReply, code: string, message: string) {
  return reply.code(409).send({ error: { code, message } })
}

export function assetRoutes(app: FastifyInstance) {
  const db = app.db
  const storage = app.storage

  const publishChanged = (request: FastifyRequest) => {
    const tenant = requireTenant(request)
    app.events.publish({
      type: 'entities.changed',
      dramaId: tenant.dramaId,
      kinds: ['assets'],
      sourceUserId: tenant.userId,
    })
  }

  // POST /api/dramas/:dramaId/assets?type=character_avatar|character_styling|location_image|prop_image|storyboard_shot|reference_audio
  app.post('/api/dramas/:dramaId/assets', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    const { type } = request.query as { type?: string }
    if (!isAssetType(type)) {
      return badRequest(reply, 'INVALID_TYPE', `type must be one of ${ASSET_TYPES.join(', ')}`)
    }
    const file = await request.file()
    if (!file) return badRequest(reply, 'MISSING_FILE', 'multipart request must contain a file')
    // toBuffer() throws FST_REQ_FILE_TOO_LARGE (statusCode 413) when the
    // upload exceeds the multipart fileSize limit — translate it into the
    // standard error envelope instead of an unhandled 500.
    let buffer: Buffer
    try {
      buffer = await file.toBuffer()
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode === 413) {
        return reply
          .code(413)
          .send({ error: { code: 'FILE_TOO_LARGE', message: 'upload exceeds the file size limit' } })
      }
      throw error
    }
    if (type === 'reference_audio' && buffer.length > REFERENCE_AUDIO_MAX_BYTES) {
      return reply
        .code(413)
        .send({ error: { code: 'FILE_TOO_LARGE', message: 'reference audio exceeds 3 MB' } })
    }

    const { assetId } = await storeAsset({ db, storage }, {
      dramaId,
      type,
      buffer,
      mimeType: file.mimetype,
    })
    publishChanged(request)
    return reply.code(201).send({ assetId })
  })

  // GET /api/dramas/:dramaId/assets/:id
  app.get('/api/dramas/:dramaId/assets/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const rows = await db
      .select()
      .from(assets)
      .where(and(eq(assets.id, id), eq(assets.dramaId, dramaId)))
    const row = rows[0]
    if (!row) return notFound(reply, 'asset not found')
    // Backends that can sign (S3) redirect straight to the object so the
    // browser fetches bytes directly; local disk cannot, so proxy them.
    const url = await storage.presignedGetUrl(row.id, app.presignTtlSeconds)
    if (url) return reply.redirect(url)
    const data = await storage.get(row.id)
    if (data === null) return notFound(reply, 'asset file missing on disk')
    return reply.header('content-type', row.mimeType).send(data)
  })

  // DELETE /api/dramas/:dramaId/assets/:id
  app.delete('/api/dramas/:dramaId/assets/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const rows = await db
      .select()
      .from(assets)
      .where(and(eq(assets.id, id), eq(assets.dramaId, dramaId)))
    const row = rows[0]
    if (!row) return notFound(reply, 'asset not found')
    // Production/storyboard images are referenced only from inside the drama
    // Loro snapshot, which the server cannot query — refuse rather than break
    // a doc that still points at them.
    if (row.type === 'storyboard_shot' || row.type === 'production_shot' || row.type === 'production_image') {
      return conflict(reply, 'ASSET_IN_USE', 'production and storyboard image assets are owned by the drama document and cannot be deleted here')
    }
    if (await assetIsReferenced(db, row.id)) {
      return conflict(reply, 'ASSET_IN_USE', 'asset is still referenced by a character, location or prop')
    }
    // Row first, object second: on a storage failure we leave an orphan blob
    // that no route can reach (they all key off the row), never a dangling row.
    await db.delete(assets).where(and(eq(assets.id, id), eq(assets.dramaId, dramaId)))
    await storage.delete(row.id)
    publishChanged(request)
    return reply.code(204).send()
  })
}
