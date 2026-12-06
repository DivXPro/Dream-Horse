/**
 * Client for the server's agent attachment API
 * (`<baseUrl>/dramas/<dramaId>/agent/sessions/<sessionId>/attachments`).
 * Reuses the shared `request` helper for the free-fetch call and the standard
 * error envelope; upload bodies are multipart FormData.
 */
import { request } from './api.js'
import type { AgentClientConfig } from './api.js'
import type { PastedTextData } from './pasted-text.js'

/** API shape: everything except the internal storage key, plus absolute download URL. */
export type AgentAttachmentDto = {
  id: string
  originalName: string
  mimeType: string
  sizeBytes: number
  createdAt: number
  downloadUrl: string
}

/** One entry of the send-box draft list: an upload, a local file, or pasted text. */
export type DraftAttachment = {
  key: string
  file?: File
  attachment?: AgentAttachmentDto
  /** Attachment-style presentation only; this data never goes to the file API. */
  pastedText?: PastedTextData
  status: 'uploading' | 'ready' | 'error'
  error?: string
}

export async function listAgentAttachments(cfg: AgentClientConfig, sessionId: string, signal?: AbortSignal) {
  return request<{ attachments: AgentAttachmentDto[] }>(
    cfg, `/sessions/${encodeURIComponent(sessionId)}/attachments`, signal ? { signal } : undefined,
  )
}

export async function uploadAgentAttachment(cfg: AgentClientConfig, sessionId: string, file: File) {
  const formData = new FormData()
  formData.append('file', file)
  // Multipart requests must not set a manual content-type header: only the
  // browser can add the boundary parameter that the server parses.
  return request<{ attachment: AgentAttachmentDto }>(cfg, `/sessions/${encodeURIComponent(sessionId)}/attachments`, {
    method: 'POST',
    body: formData,
  })
}

export async function deleteAgentAttachment(cfg: AgentClientConfig, sessionId: string, id: string) {
  return request<void>(cfg, `/sessions/${encodeURIComponent(sessionId)}/attachments/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}
