import type { FileUIPart, TextUIPart, UIMessage } from 'ai'
import { decodeUtf8Attachment, hasNativeFileSignature, isTextAttachment, supportsNativeFile } from './content.js'
import { attachmentIdFromUrl } from './references.js'
import type { AgentApi } from '../tools/api.js'
import { AgentAttachmentError, type AgentAttachmentLimits, type AttachmentScope } from './types.js'

type PromptAttachment = { id: string; originalName: string; mimeType: string; sizeBytes: number }

export type ResolveAgentAttachmentMessagesOptions = {
  agentApi: Pick<AgentApi, 'listAttachments' | 'readAttachmentContent'>
  scope: Pick<AttachmentScope, 'dramaId' | 'sessionId'>
  limits: Pick<AgentAttachmentLimits, 'maxPerMessage' | 'textInlineMaxBytes'>
  /** Provider-declared native file media types; empty = text/metadata only. */
  nativeFileMediaTypes: string[]
  /** When set, previous messages contribute attachment metadata only. */
  currentMessageId?: string
  onChunkedAttachment?: (messageId: string, attachmentId: string) => void
}

/**
 * Resolves persisted attachment references into model-ready parts. The input
 * messages are never mutated — the client transcript keeps its lightweight
 * file URLs. File references on every role must point to an attachment
 * in this session. AgentApi supplies the content or metadata by ID.
 */
export async function resolveAgentAttachmentMessages(
  messages: UIMessage[],
  opts: ResolveAgentAttachmentMessagesOptions,
): Promise<UIMessage[]> {
  const resolved: UIMessage[] = []
  let historyAttachments: Map<string, PromptAttachment> | undefined
  for (const message of messages) {
    const fileCount = message.parts.reduce((count, part) => count + (part.type === 'file' ? 1 : 0), 0)
    if (fileCount === 0) {
      resolved.push(message)
      continue
    }
    if (fileCount > opts.limits.maxPerMessage) {
      throw new AgentAttachmentError(400, 'ATTACHMENT_LIMIT_EXCEEDED', `message has ${fileCount} attachments (max ${opts.limits.maxPerMessage})`)
    }
    const parts: UIMessage['parts'] = []
    for (const part of message.parts) {
      if (part.type !== 'file') {
        parts.push(part)
        continue
      }
      const id = attachmentId(part.url, opts.scope)
      if (opts.currentMessageId === undefined || message.id === opts.currentMessageId) {
        parts.push(...await resolveFilePart(part, id, message.id, opts))
        continue
      }
      if (!historyAttachments) {
        const result = await opts.agentApi.listAttachments(opts.scope.sessionId)
        if (!result.ok) throw new AgentAttachmentError(result.status, result.code ?? 'ATTACHMENT_READ_FAILED', result.message)
        historyAttachments = new Map(result.value.map((attachment) => [attachment.id, attachment]))
      }
      const attachment = historyAttachments.get(id)
      if (!attachment) throw new AgentAttachmentError(404, 'ATTACHMENT_NOT_FOUND', 'attachment not found')
      parts.push(metadataTextPart(attachment, attachment.mimeType === 'application/pdf' || isTextAttachment(attachment)))
    }
    resolved.push({ ...message, parts })
  }
  return resolved
}

function attachmentId(url: string, scope: ResolveAgentAttachmentMessagesOptions['scope']): string {
  let id: string | null
  try {
    id = attachmentIdFromUrl(url, scope)
  } catch {
    throw new AgentAttachmentError(400, 'INVALID_ATTACHMENT_URL', 'invalid attachment URL in message')
  }
  if (id === null) {
    throw new AgentAttachmentError(400, 'INVALID_ATTACHMENT_URL', 'attachment URL does not point at this session')
  }
  return id
}

async function resolveFilePart(
  part: FileUIPart,
  id: string,
  messageId: string,
  opts: ResolveAgentAttachmentMessagesOptions,
): Promise<(TextUIPart | FileUIPart)[]> {
  const result = await opts.agentApi.readAttachmentContent(opts.scope.sessionId, id)
  if (!result.ok) throw new AgentAttachmentError(result.status, result.code ?? 'ATTACHMENT_READ_FAILED', result.message)
  const { data, originalName, mimeType } = result.value
  const attachment = { id, originalName, mimeType, sizeBytes: data.byteLength }
  const text = decodeUtf8Attachment(attachment, data)
  if (text !== null && data.byteLength <= opts.limits.textInlineMaxBytes) {
    return [inlineTextPart(attachment.originalName, text)]
  }
  const textReadable = text !== null || mimeType === 'application/pdf'
  if (textReadable) opts.onChunkedAttachment?.(messageId, id)
  const metadata = metadataTextPart(attachment, textReadable)
  if (supportsNativeFile(attachment.mimeType, opts.nativeFileMediaTypes)) {
    if (!hasNativeFileSignature(attachment.mimeType, data)) {
      throw new AgentAttachmentError(400, 'ATTACHMENT_INVALID_CONTENT', `attachment content does not match ${attachment.mimeType}`)
    }
    const file: FileUIPart = {
      ...part,
      url: `data:${attachment.mimeType};base64,${data.toString('base64')}`,
      // DB metadata is authoritative — the client-supplied mediaType is dropped.
      mediaType: attachment.mimeType,
    }
    return textReadable || mimeType.startsWith('image/') ? [file, metadata] : [file]
  }
  return [metadata]
}

function inlineTextPart(name: string, text: string): TextUIPart {
  return { type: 'text', text: `\n[附件: ${name}]\n${text}\n[/附件]\n` }
}

/** Manifest for content the model does not natively read: id, name, MIME, size. */
function metadataTextPart(attachment: PromptAttachment, textReadable: boolean): TextUIPart {
  const text = [
    '',
    `[附件: ${attachment.originalName}]`,
    `附件ID: ${attachment.id}`,
    `文件名: ${attachment.originalName}`,
    `MIME: ${attachment.mimeType}`,
    `大小: ${attachment.sizeBytes} 字节`,
    ...(textReadable ? ['读取: 使用 read_attachment 按附件 ID 分段读取全文，直到 nextOffset 为 null。'] : []),
    ...(attachment.mimeType.startsWith('image/') ? ['读取: 使用 read_image_attachment 按附件ID识别图片中的文字。'] : []),
    '[/附件]',
    '',
  ].join('\n')
  return { type: 'text', text }
}
