import type { FastifyInstance, FastifyReply } from 'fastify'
import { and, eq } from 'drizzle-orm'
import { imageSize } from 'image-size'
import { createId } from '@dreamloom/script-core'
import { assets } from '../db/schema.js'
import { assetIsReferenced } from '../storage/reap.js'

const ASSET_TYPES = ['character_avatar', 'character_styling', 'location_image', 'storyboard_shot'] as const
type AssetType = (typeof ASSET_TYPES)[number]

function isAssetType(value: unknown): value is AssetType {
  return typeof value === 'string' && (ASSET_TYPES as readonly string[]).includes(value)
}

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

  // POST /api/workspaces/:workspaceId/assets?type=character_avatar|character_styling|location_image|storyboard_shot
  app.post('/api/workspaces/:workspaceId/assets', async (request, reply) => {
    const { workspaceId } = request.params as { workspaceId: string }
    const { type } = request.query as { type?: string }
    if (!isAssetType(type)) {
      return badRequest(reply, 'INVALID_TYPE', 'type must be character_avatar, character_styling, location_image or storyboard_shot')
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

    let width: number | null = null
    let height: number | null = null
    try {
      const size = imageSize(new Uint8Array(buffer))
      width = size.width ?? null
      height = size.height ?? null
    } catch {
      // Not a decodable image; store without dimensions.
    }

    const assetId = createId('asset')
    // The storage object key is the asset id itself.
    await storage.put(assetId, buffer, file.mimetype)

    await db.insert(assets).values({
      id: assetId,
      workspaceId,
      type,
      mimeType: file.mimetype,
      width,
      height,
      createdAt: Date.now(),
    })
    return { assetId }
  })

  // GET /api/workspaces/:workspaceId/assets/:id
  app.get('/api/workspaces/:workspaceId/assets/:id', async (request, reply) => {
    const { workspaceId, id } = request.params as { workspaceId: string; id: string }
    const rows = await db
      .select()
      .from(assets)
      .where(and(eq(assets.id, id), eq(assets.workspaceId, workspaceId)))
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

  // DELETE /api/workspaces/:workspaceId/assets/:id
  app.delete('/api/workspaces/:workspaceId/assets/:id', async (request, reply) => {
    const { workspaceId, id } = request.params as { workspaceId: string; id: string }
    const rows = await db
      .select()
      .from(assets)
      .where(and(eq(assets.id, id), eq(assets.workspaceId, workspaceId)))
    const row = rows[0]
    if (!row) return notFound(reply, 'asset not found')
    // storyboard_shot assets are referenced only from inside the workspace
    // Loro snapshot, which the server cannot query — refuse rather than break
    // a doc that still points at them.
    if (row.type === 'storyboard_shot') {
      return conflict(reply, 'ASSET_IN_USE', 'storyboard shot assets are owned by the workspace document and cannot be deleted here')
    }
    if (await assetIsReferenced(db, row.id)) {
      return conflict(reply, 'ASSET_IN_USE', 'asset is still referenced by a character or location')
    }
    // Row first, object second: on a storage failure we leave an orphan blob
    // that no route can reach (they all key off the row), never a dangling row.
    await db.delete(assets).where(and(eq(assets.id, id), eq(assets.workspaceId, workspaceId)))
    await storage.delete(row.id)
    return reply.code(204).send()
  })
}
