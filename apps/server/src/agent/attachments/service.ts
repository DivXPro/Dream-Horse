import { createId } from '@dreamloom/script-core'
import type { Db } from '../../db/index.js'
import { DEFAULT_PRESIGN_TTL_SECONDS } from '../../storage/index.js'
import type { ObjectStorage } from '../../storage/types.js'
import { DEFAULT_AGENT_ATTACHMENT_LIMITS } from './config.js'
import { AgentAttachmentRepository } from './repository.js'
import { messageReferencesAttachment } from './references.js'
import {
  AgentAttachmentError,
  type AgentAttachment,
  type AgentAttachmentLimits,
  type AttachmentDownload,
  type AttachmentScope,
} from './types.js'

const SAFE_FILENAME_MAX = 255

/**
 * Display/download name only — never a storage path: strip control characters
 * and path separators, fall back for empty names, cap at 255 chars.
 */
function safeFilename(name: string): string {
  const cleaned = name.replace(/[/\\\u0000-\u001f\u007f]/g, '')
  return (cleaned === '' ? 'attachment' : cleaned).slice(0, SAFE_FILENAME_MAX)
}

export type AgentAttachmentServiceOptions = {
  db: Db
  storage: ObjectStorage
  presignTtlSeconds?: number
  limits?: AgentAttachmentLimits
}

/**
 * Sole business entry for agent attachment metadata and bytes. Repository and
 * ObjectStorage stay behind this class; storage keys are always
 * server-generated as `agent-attachments/<workspace>/<session>/<id>`.
 */
export class AgentAttachmentService {
  readonly limits: AgentAttachmentLimits
  private readonly presignTtlSeconds: number
  private readonly storage: ObjectStorage
  private repo: AgentAttachmentRepository

  constructor(opts: AgentAttachmentServiceOptions) {
    this.repo = new AgentAttachmentRepository(opts.db)
    this.storage = opts.storage
    this.presignTtlSeconds = opts.presignTtlSeconds ?? DEFAULT_PRESIGN_TTL_SECONDS
    this.limits = opts.limits ?? DEFAULT_AGENT_ATTACHMENT_LIMITS
  }

  async upload(
    scope: AttachmentScope,
    input: { originalName: string; mimeType: string; data: Buffer },
  ): Promise<AgentAttachment> {
    await this.repo.assertSession(scope)
    if (input.data.byteLength > this.limits.maxBytes) {
      throw new AgentAttachmentError(413, 'FILE_TOO_LARGE', 'attachment exceeds the file size limit')
    }
    await this.repo.assertSessionCapacity(scope, input.data.byteLength, this.limits.maxSessionBytes)
    const id = createId('attachment')
    const storageKey = `agent-attachments/${scope.workspaceId}/${scope.sessionId}/${id}`
    await this.storage.put(storageKey, input.data, input.mimeType)
    try {
      return await this.repo.insert({
        id,
        workspaceId: scope.workspaceId,
        userId: scope.userId,
        sessionId: scope.sessionId,
        storageKey,
        originalName: safeFilename(input.originalName),
        mimeType: input.mimeType,
        sizeBytes: input.data.byteLength,
        createdAt: Date.now(),
      })
    } catch (error) {
      // Metadata write failed — roll back the object so no orphan bytes stay behind.
      await this.storage.delete(storageKey).catch(() => undefined)
      throw error
    }
  }

  async list(scope: AttachmentScope): Promise<AgentAttachment[]> {
    return this.repo.list(scope)
  }

  async getMetadata(scope: AttachmentScope, id: string): Promise<AgentAttachment> {
    return this.require(scope, id)
  }

  async read(scope: AttachmentScope, id: string): Promise<{ attachment: AgentAttachment; data: Buffer }> {
    const attachment = await this.require(scope, id)
    const data = await this.storage.get(attachment.storageKey)
    if (!data) {
      throw new AgentAttachmentError(404, 'ATTACHMENT_CONTENT_MISSING', 'attachment content is missing from storage')
    }
    return { attachment, data }
  }

  async download(scope: AttachmentScope, id: string): Promise<AttachmentDownload> {
    const attachment = await this.require(scope, id)
    const disposition = `attachment; filename="attachment"; filename*=UTF-8''${encodeURIComponent(attachment.originalName)}`
    const url = await this.storage.presignedGetUrl(attachment.storageKey, this.presignTtlSeconds, {
      contentType: attachment.mimeType,
      contentDisposition: disposition,
    })
    if (url) return { kind: 'redirect', url, filename: attachment.originalName }
    const data = await this.storage.get(attachment.storageKey)
    if (!data) {
      throw new AgentAttachmentError(404, 'ATTACHMENT_CONTENT_MISSING', 'attachment content is missing from storage')
    }
    // Original MIME lets the route layer serve bytes with X-Content-Type-Options: nosniff.
    return { kind: 'content', data, mimeType: attachment.mimeType, filename: attachment.originalName }
  }

  async delete(scope: AttachmentScope, id: string): Promise<void> {
    const attachment = await this.require(scope, id)
    const messages = await this.repo.getSessionMessages(scope)
    let referenced: boolean
    try {
      referenced = messageReferencesAttachment(messages, id, scope)
    } catch {
      throw new AgentAttachmentError(400, 'INVALID_ATTACHMENT_URL', 'invalid attachment URL in persisted message')
    }
    if (referenced) {
      throw new AgentAttachmentError(409, 'ATTACHMENT_IN_USE', 'attachment is referenced by a persisted message')
    }
    await this.repo.delete(scope, id)
    await this.storage.delete(attachment.storageKey)
  }

  /** Scoped session delete plus best-effort object cleanup; idempotent. */
  async deleteForSession(scope: AttachmentScope): Promise<void> {
    const attachments = await this.repo.list(scope)
    await this.repo.deleteSession(scope)
    for (const attachment of attachments) {
      await this.storage.delete(attachment.storageKey).catch(() => undefined)
    }
  }

  private async require(scope: AttachmentScope, id: string): Promise<AgentAttachment> {
    const attachment = await this.repo.get(scope, id)
    if (!attachment) {
      throw new AgentAttachmentError(404, 'ATTACHMENT_NOT_FOUND', 'attachment not found')
    }
    return attachment
  }
}
