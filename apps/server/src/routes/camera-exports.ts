import { and, eq } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { CameraAgentError, bytesToBase64, cameraProductionDestinationSchema, createId } from '@dreamloom/script-core'
import { appendCameraProductionExport } from '@dreamloom/agent-runtime/agent/script-commands'
import { cameraExportRoute } from '../agent/delegated-routes.js'
import { writeDbBatch } from '../db/index.js'
import { assets, dramaUpdates, scene3dScenes } from '../db/schema.js'
import { stageCloneVisible } from '../stage/blobs.js'
import { cameraExportDimensions, PRODUCTION_VIDEO_MAX_BYTES } from '../storage/assets.js'
import { readDramaSession, sequenceDramaUpdates, withDramaScriptLock } from '../storage/script.js'
import { requireTenant } from '../tenancy.js'

const exportQuery = cameraProductionDestinationSchema.extend({ kind: z.enum(['image', 'video']) })

function fail(reply: FastifyReply, status: number, code: string, message: string) {
  reply.code(status)
  return { error: { code, message } }
}

function inactiveTurn(reply: FastifyReply) {
  return fail(reply, 403, 'AGENT_SCOPE_FORBIDDEN', 'Camera Studio turn is no longer active')
}

async function readUpload(request: FastifyRequest, fileSize?: number) {
  let upload: { data: Buffer; fileName: string; mimeType: string } | undefined
  for await (const part of request.parts({ preservePath: true, ...(fileSize !== undefined && { limits: { fileSize } }) })) {
    if (upload || part.type !== 'file' || part.fieldname !== 'file') {
      if (part.type === 'file') part.file.resume()
      request.raw.resume()
      throw new Error('expected a single file part')
    }
    upload = { data: await part.toBuffer(), fileName: part.filename, mimeType: part.mimetype.split(';', 1)[0]! }
  }
  if (!upload) throw new Error('missing file')
  return upload
}

export function cameraExportRoutes(app: FastifyInstance, opts: { maxUploadBytes?: number | undefined }) {
  app.post(cameraExportRoute, async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    const isActive = request.cameraTurnIsActive
    if (!isActive || !await isActive()) return inactiveTurn(reply)

    const query = exportQuery.safeParse(request.query)
    if (!query.success) return fail(reply, 400, 'INVALID_EXPORT_REQUEST', 'expected a production destination and media kind')
    const { kind, ...target } = query.data
    let upload: Awaited<ReturnType<typeof readUpload>>
    try {
      upload = await readUpload(request, kind === 'video' ? opts.maxUploadBytes ?? PRODUCTION_VIDEO_MAX_BYTES : undefined)
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode === 413) return fail(reply, 413, 'FILE_TOO_LARGE', 'upload exceeds the file size limit')
      return fail(reply, 400, 'INVALID_EXPORT_UPLOAD', 'upload must contain one Camera Studio media file')
    }
    const { fileName, mimeType, data } = upload
    if (!fileName || fileName.length > 255 || fileName === '.' || fileName === '..' || /[\\/\u0000-\u001f]/.test(fileName)) {
      return fail(reply, 400, 'INVALID_EXPORT_FILENAME', 'expected a plain file name of 1..255 characters')
    }
    const dimensions = cameraExportDimensions(kind, mimeType, data)
    if (!dimensions) return fail(reply, 400, 'INVALID_CAMERA_STUDIO_EXPORT', 'expected rendered Camera Studio media')

    const disconnect = new AbortController()
    const onClose = () => { if (!reply.raw.writableFinished) disconnect.abort() }
    const toolSignal = app.principalDelegation.getStore()?.signal
    const signal = toolSignal ? AbortSignal.any([disconnect.signal, toolSignal]) : disconnect.signal
    if (reply.raw.destroyed || signal.aborted) return fail(reply, 499, 'ABORTED', 'Camera Studio export was cancelled')
    reply.raw.once('close', onClose)
    const assetId = createId('asset')
    let committed = false
    try {
      await app.storage.put(assetId, data, mimeType)
      return await withDramaScriptLock(dramaId, async () => {
        let recovery: Uint8Array | undefined
        const session = await readDramaSession(app.db, dramaId, (bytes) => { recovery = bytes })
        const version = session.getVersionBytes()
        const receipt = appendCameraProductionExport(session, { target, kind, assetId, name: fileName, signal })
        const update = session.exportUpdateFrom(version)
        const createdAt = Date.now()
        const rows = await sequenceDramaUpdates(app.db, dramaId, (recovery ? [recovery, update] : [update])
          .map((bytes) => ({ bytes: bytesToBase64(bytes), createdAt })))
        const stage = app.db.select({ id: scene3dScenes.id }).from(scene3dScenes).where(and(
          eq(scene3dScenes.id, target.sceneId), eq(scene3dScenes.dramaId, dramaId),
          eq(scene3dScenes.scope, 'drama'), stageCloneVisible(app.db, scene3dScenes.cloneGroupId),
        )).limit(1)
        const authorized = await isActive()
        if (signal.aborted || reply.raw.destroyed) throw new CameraAgentError('ABORTED')
        if (!authorized) return inactiveTurn(reply)
        committed = await writeDbBatch(app.db, stage, [
          app.db.insert(assets).values({ id: assetId, dramaId, type: `production_${kind}`, mimeType, ...dimensions, createdAt }),
          app.db.insert(dramaUpdates).values(rows),
        ])
        if (!committed) throw new CameraAgentError('PRODUCTION_DESTINATION_UNAVAILABLE')
        app.events.publish({ type: 'entities.changed', dramaId, kinds: ['assets', 'script'], sourceUserId: userId })
        reply.code(201)
        return receipt
      })
    } catch (error) {
      if (error instanceof CameraAgentError) {
        if (error.code === 'ABORTED') return fail(reply, 499, error.code, 'Camera Studio export was cancelled')
        if (error.code === 'PRODUCTION_DESTINATION_UNAVAILABLE') return fail(reply, 409, error.code, 'production destination unavailable')
      }
      request.log.error({ err: error, assetId }, 'Camera Studio export failed')
      return fail(reply, 500, 'EXPORT_COMMIT_FAILED', 'Camera Studio export could not be committed')
    } finally {
      reply.raw.off('close', onClose)
      if (!committed) await app.storage.delete(assetId).catch((error: unknown) => {
        request.log.error({ err: error, assetId }, 'Failed to remove uncommitted Camera Studio media')
      })
    }
  })
}
