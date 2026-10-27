import { agentAttachments } from '../../db/schema.js'

/** Tenant + owner + session the attachment belongs to. */
export type AttachmentScope = { workspaceId: string; userId: string; sessionId: string }

export type AgentAttachmentLimits = {
  maxBytes: number
  maxPerMessage: number
  maxSessionBytes: number
  textInlineMaxBytes: number
}

/** Business error with an HTTP status and a stable machine-readable code. */
export class AgentAttachmentError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
  ) {
    super(message)
    this.name = 'AgentAttachmentError'
  }
}

export type AgentAttachment = typeof agentAttachments.$inferSelect

/** Bytes inline (local disk backend) or a time-limited direct URL (S3). */
export type AttachmentDownload =
  | { kind: 'content'; data: Buffer; mimeType: string; filename: string }
  | { kind: 'redirect'; url: string; filename: string }
