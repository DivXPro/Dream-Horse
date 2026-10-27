import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { attachmentPath } from '../agent/attachments/references.js'
import {
  AgentAttachmentError,
  type AgentAttachment,
  type AttachmentScope,
} from '../agent/attachments/types.js'
import { requireTenant } from '../tenancy.js'

type SessionParams = { sessionId: string }
type AttachmentParams = { sessionId: string; attachmentId: string }

function contentDisposition(filename: string): string {
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  return `attachment; filename="attachment"; filename*=UTF-8''${encoded}`
}

/** API shape: everything except the internal storage key, plus absolute download URL. */
function toDto(
  attachment: AgentAttachment,
  scope: Pick<AttachmentScope, 'workspaceId' | 'sessionId'>,
  request: FastifyRequest,
) {
  const { storageKey: _omit, ...rest } = attachment
  const base = `${request.protocol}://${request.headers.host ?? 'localhost'}`
  return { ...rest, downloadUrl: new URL(attachmentPath(scope, attachment.id), base).toString() }
}

/** Maps service errors onto the standard envelope; unknown errors keep propagating. */
function attachmentError(reply: FastifyReply, error: unknown) {
  if (error instanceof AgentAttachmentError) {
    return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } })
  }
  // file.toBuffer() throws a 413-status error when the upload exceeds the
  // multipart fileSize limit.
  if ((error as { statusCode?: number }).statusCode === 413) {
    return reply.code(413).send({ error: { code: 'FILE_TOO_LARGE', message: 'upload exceeds the file size limit' } })
  }
  throw error
}

export function agentAttachmentRoutes(app: FastifyInstance) {
  // POST /api/workspaces/:workspaceId/agent/sessions/:sessionId/attachments
  app.post('/api/workspaces/:workspaceId/agent/sessions/:sessionId/attachments', async (request, reply) => {
    const tenant = requireTenant(request)
    const { sessionId } = request.params as SessionParams
    const file = await request.file({ limits: { fileSize: app.agentAttachments.limits.maxBytes } })
    if (!file) {
      return reply.code(400).send({ error: { code: 'MISSING_FILE', message: 'multipart request must contain a file' } })
    }
    try {
      const data = await file.toBuffer()
      const attachment = await app.agentAttachments.upload(
        { ...tenant, sessionId },
        { originalName: file.filename, mimeType: file.mimetype, data },
      )
      return reply.code(201).send({ attachment: toDto(attachment, { ...tenant, sessionId }, request) })
    } catch (error) {
      return attachmentError(reply, error)
    }
  })

  // GET /api/workspaces/:workspaceId/agent/sessions/:sessionId/attachments
  app.get('/api/workspaces/:workspaceId/agent/sessions/:sessionId/attachments', async (request, reply) => {
    const tenant = requireTenant(request)
    const { sessionId } = request.params as SessionParams
    const scope = { ...tenant, sessionId }
    try {
      const attachments = await app.agentAttachments.list(scope)
      return { attachments: attachments.map((attachment) => toDto(attachment, scope, request)) }
    } catch (error) {
      return attachmentError(reply, error)
    }
  })

  // GET /api/workspaces/:workspaceId/agent/sessions/:sessionId/attachments/:attachmentId/content
  app.get(
    '/api/workspaces/:workspaceId/agent/sessions/:sessionId/attachments/:attachmentId/content',
    async (request, reply) => {
      const tenant = requireTenant(request)
      const { sessionId, attachmentId } = request.params as AttachmentParams
      try {
        const download = await app.agentAttachments.download({ ...tenant, sessionId }, attachmentId)
        return reply
          .header('content-type', download.mimeType)
          .header('content-disposition', contentDisposition(download.filename))
          .header('x-content-type-options', 'nosniff')
          .send(download.data)
      } catch (error) {
        return attachmentError(reply, error)
      }
    },
  )

  // DELETE /api/workspaces/:workspaceId/agent/sessions/:sessionId/attachments/:attachmentId
  app.delete(
    '/api/workspaces/:workspaceId/agent/sessions/:sessionId/attachments/:attachmentId',
    async (request, reply) => {
      const tenant = requireTenant(request)
      const { sessionId, attachmentId } = request.params as AttachmentParams
      try {
        await app.agentAttachments.delete({ ...tenant, sessionId }, attachmentId)
        return reply.code(204).send()
      } catch (error) {
        return attachmentError(reply, error)
      }
    },
  )
}
