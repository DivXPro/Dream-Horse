import { createHash } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { and, eq } from 'drizzle-orm'
import { imageSize } from 'image-size'
import { assets } from '../db/schema.js'
import { assetRetentionMessage, deleteAssetObjects, deleteUnreferencedAsset } from '../storage/reap.js'
import {
  ASSET_TYPES,
  isAssetType,
  PRODUCTION_VIDEO_MAX_BYTES,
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

export function sendMediaBytes(reply: FastifyReply, data: Buffer, range: string | undefined) {
  reply.header('accept-ranges', 'bytes').header('x-content-type-options', 'nosniff')
  const match = /^bytes=(\d*)-(\d*)$/.exec(range ?? '')
  if (!match) return reply.send(data)
  const [, first, last] = match
  const start = first ? Number(first) : Math.max(0, data.length - Number(last))
  const end = first && last ? Math.min(Number(last), data.length - 1) : data.length - 1
  if (start > end) {
    return reply.code(416).header('content-range', `bytes */${data.length}`).send()
  }
  return reply.code(206)
    .header('content-range', `bytes ${start}-${end}/${data.length}`)
    .send(data.subarray(start, end + 1))
}

export function assetRoutes(app: FastifyInstance, opts: { maxUploadBytes?: number | undefined }) {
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

  // POST /api/dramas/:dramaId/assets?type=character_avatar|character_styling|set_image|prop_image|storyboard_shot|reference_audio
  app.post('/api/dramas/:dramaId/assets', async (request, reply) => {
    const { dramaId } = request.params as { dramaId: string }
    const { type } = request.query as { type?: string }
    if (type === 'video_preview_frame') {
      return badRequest(reply, 'INVALID_TYPE', 'preview frames are generated from a source video')
    }
    if (!isAssetType(type)) {
      return badRequest(reply, 'INVALID_TYPE', `type must be one of ${ASSET_TYPES.join(', ')}`)
    }
    const file = await request.file(type === 'production_video'
      ? { limits: { fileSize: opts.maxUploadBytes ?? PRODUCTION_VIDEO_MAX_BYTES } }
      : undefined)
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
    if (type === 'production_video' && (!/^video\/[a-z0-9.+-]+$/i.test(file.mimetype) || buffer.length === 0)) {
      return badRequest(reply, 'INVALID_VIDEO', 'upload must contain a video file')
    }

    let styleAssetId: string | undefined
    if (type === 'production_style_reference') {
      try {
        if (file.mimetype !== 'image/webp' || imageSize(buffer).type !== 'webp') {
          return badRequest(reply, 'INVALID_IMAGE', 'style reference must be a WebP image')
        }
      } catch {
        return badRequest(reply, 'INVALID_IMAGE', 'style reference must be a WebP image')
      }
      const digest = createHash('sha256').update(dramaId).update('\0').update(buffer).digest('hex')
      styleAssetId = `asset_style_${digest}`
    }
    const { assetId } = await storeAsset({ db, storage }, {
      dramaId,
      type,
      buffer,
      mimeType: file.mimetype,
      ...(styleAssetId ? { assetId: styleAssetId } : {}),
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
    reply.header('content-type', row.mimeType)
    return row.type === 'production_video' ? sendMediaBytes(reply, data, request.headers.range) : reply.send(data)
  })

  // GET /api/dramas/:dramaId/agent/assets/:id
  // Agent readers always receive the bytes, never an object-storage redirect.
  app.get('/api/dramas/:dramaId/agent/assets/:id', async (request, reply) => {
    const { dramaId, id } = request.params as { dramaId: string; id: string }
    const [row] = await db
      .select()
      .from(assets)
      .where(and(eq(assets.id, id), eq(assets.dramaId, dramaId)))
    if (!row) return notFound(reply, 'asset not found')
    if (!row.mimeType.startsWith('image/')) {
      return reply.code(415).send({ error: { code: 'INVALID_IMAGE', message: 'asset must be an image' } })
    }
    const data = await storage.get(row.id)
    if (data === null) return notFound(reply, 'asset file missing from storage')
    if (data.byteLength > app.agentAttachments.limits.maxBytes) {
      return reply.code(413).send({ error: { code: 'FILE_TOO_LARGE', message: 'asset exceeds the Agent image size limit' } })
    }
    reply.header('content-type', row.mimeType)
      .header('content-disposition', 'attachment')
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, no-store')
    return reply.send(data)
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
    const type = await deleteUnreferencedAsset(db, row.id, dramaId)
    if (!type) {
      return conflict(reply, 'ASSET_IN_USE', assetRetentionMessage(row.type))
    }
    // Row first, object second: on a storage failure we leave an orphan blob
    // that no route can reach (they all key off the row), never a dangling row.
    await deleteAssetObjects(db, storage, row.id, dramaId, type)
    publishChanged(request)
    return reply.code(204).send()
  })
}
