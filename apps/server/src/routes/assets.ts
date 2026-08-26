import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { and, eq } from 'drizzle-orm'
import { imageSize } from 'image-size'
import { createId } from '@dreamloom/script-core'
import { assets } from '../db/schema.js'

const ASSET_TYPES = ['character_avatar', 'location_image', 'storyboard_shot'] as const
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

export function assetRoutes(app: FastifyInstance) {
  const db = app.db

  // POST /api/workspaces/:workspaceId/assets?type=character_avatar|location_image|storyboard_shot
  app.post('/api/workspaces/:workspaceId/assets', async (request, reply) => {
    const { workspaceId } = request.params as { workspaceId: string }
    const { type } = request.query as { type?: string }
    if (!isAssetType(type)) {
      return badRequest(reply, 'INVALID_TYPE', 'type must be character_avatar, location_image or storyboard_shot')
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
    // storagePath is the absolute on-disk path: <assetsDir>/<assetId>.
    mkdirSync(app.assetsDir, { recursive: true })
    const storagePath = join(app.assetsDir, assetId)
    writeFileSync(storagePath, buffer)

    await db.insert(assets).values({
      id: assetId,
      workspaceId,
      type,
      storagePath,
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
    let data: Buffer
    try {
      data = readFileSync(row.storagePath)
    } catch {
      return notFound(reply, 'asset file missing on disk')
    }
    return reply.header('content-type', row.mimeType).send(data)
  })
}
