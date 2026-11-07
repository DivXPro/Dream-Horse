import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { decodeUtf8Attachment } from '../attachments/content.js'
import { extractPdfText } from '../attachments/pdf.js'
import type { AgentAttachmentService } from '../attachments/service.js'
import type { AgentAttachment, AttachmentScope } from '../attachments/types.js'

/** Metadata DTO only — storageKey stays server-internal, never exposed to the model. */
function toToolDto(attachment: AgentAttachment) {
  const { id, originalName, mimeType, sizeBytes, createdAt } = attachment
  return { id, originalName, mimeType, sizeBytes, createdAt }
}

/**
 * Read-only session attachment tools: metadata listing and decoded text reads
 * scoped to the current chat session. All access goes through the attachment
 * service (ownership enforced there); nothing writes DB or objects.
 */
export function attachmentTools(ctx: { service: AgentAttachmentService; scope: AttachmentScope }): Record<string, Tool> {
  return {
    list_session_attachments: tool({
      description: '列出当前 Agent 会话的附件元数据',
      inputSchema: z.object({}),
      execute: async () => ({ attachments: (await ctx.service.list(ctx.scope)).map(toToolDto) }),
    }),
    read_attachment: tool({
      description: '按解码后 Unicode 字符范围读取当前会话的文本或 PDF 附件;其他二进制附件不可读取',
      inputSchema: z.object({
        attachmentId: z.string(),
        offset: z.number().int().min(0).default(0),
        length: z.number().int().min(1).max(32000).default(12000),
      }),
      execute: async ({ attachmentId, offset, length }) => {
        const { attachment, data } = await ctx.service.read(ctx.scope, attachmentId)
        let decoded = decodeUtf8Attachment(attachment, data)
        if (decoded === null && attachment.mimeType === 'application/pdf') {
          try {
            const { text } = await extractPdfText(data)
            decoded = text
          } catch (error) {
            console.error('[agent-attachments] PDF text extraction failed', { attachmentId, error })
            return { code: 'ATTACHMENT_TEXT_UNSUPPORTED', attachmentId }
          }
        }
        if (decoded === null) return { code: 'ATTACHMENT_TEXT_UNSUPPORTED', attachmentId }
        const chars = Array.from(decoded)
        return {
          attachmentId,
          content: chars.slice(offset, offset + length).join(''),
          totalChars: chars.length,
          hasMore: offset + length < chars.length,
        }
      },
    }),
  }
}
