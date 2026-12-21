import type { agentAttachments } from '../../db/schema.js'

export { AgentAttachmentError } from '@dreamloom/agent-runtime/agent/attachments/types'
export type { AgentAttachmentLimits, AttachmentScope } from '@dreamloom/agent-runtime/agent/attachments/types'

export type AgentAttachment = typeof agentAttachments.$inferSelect

/** Bytes proxied through the application so final-response security headers are guaranteed. */
export type AttachmentDownload = { kind: 'content'; data: Buffer; mimeType: string; filename: string }
