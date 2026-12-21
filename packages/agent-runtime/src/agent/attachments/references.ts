import type { UIMessage } from 'ai'
import type { AttachmentScope } from './types.js'

/**
 * Canonical API path of an attachment's bytes. The route layer serves and
 * signs exactly this shape; message parts persist absolute URLs whose
 * pathname must match regardless of origin.
 */
export function attachmentPath(
  scope: Pick<AttachmentScope, 'dramaId' | 'sessionId'>,
  id: string,
) {
  return `/api/dramas/${encodeURIComponent(scope.dramaId)}/agent/sessions/${encodeURIComponent(scope.sessionId)}/attachments/${encodeURIComponent(id)}/content`
}

/**
 * Reverse of `attachmentPath` for a persisted message URL. Only the pathname
 * is compared, so an absolute URL from any origin resolves; null when the
 * path does not point at this scope's attachment content endpoint. Throws on
 * malformed URLs or percent-encoding — callers map that to 400
 * `INVALID_ATTACHMENT_URL`.
 */
export function attachmentIdFromUrl(url: string, scope: Pick<AttachmentScope, 'dramaId' | 'sessionId'>) {
  const pathname = new URL(url, 'http://attachment.invalid').pathname
  const prefix = `/api/dramas/${encodeURIComponent(scope.dramaId)}/agent/sessions/${encodeURIComponent(scope.sessionId)}/attachments/`
  if (!pathname.startsWith(prefix) || !pathname.endsWith('/content')) return null
  const encodedId = pathname.slice(prefix.length, -'/content'.length)
  if (!encodedId || encodedId.includes('/')) return null
  return decodeURIComponent(encodedId)
}

/** True when any persisted message part still references this attachment id. */
export function messageReferencesAttachment(
  messages: UIMessage[],
  id: string,
  scope: AttachmentScope,
): boolean {
  return messages.some((message) =>
    message.parts.some((part) => {
      if (part.type !== 'file') return false
      return attachmentIdFromUrl(part.url, scope) === id
    }),
  )
}
