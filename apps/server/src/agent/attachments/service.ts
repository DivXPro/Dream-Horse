import { createId } from '@dreamloom/script-core'
import type { Db } from '../../db/index.js'
import type { ObjectStorage } from '../../storage/types.js'
import { DEFAULT_AGENT_ATTACHMENT_LIMITS } from '@dreamloom/agent-runtime/agent/attachments/config'
import { AgentAttachmentRepository } from './repository.js'
import { messageReferencesAttachment } from '@dreamloom/agent-runtime/agent/attachments/references'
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
  /** Kept for caller compatibility; attachment responses are always proxied. */
  presignTtlSeconds?: number
  limits?: AgentAttachmentLimits
}

/**
 * Sole business entry for agent attachment metadata and bytes. Repository and
 * ObjectStorage stay behind this class; storage keys are always
 * server-generated as `agent-attachments/<drama>/<session>/<id>`.
 */
export class AgentAttachmentService {
  readonly limits: AgentAttachmentLimits
  private readonly storage: ObjectStorage
  private repo: AgentAttachmentRepository

  constructor(opts: AgentAttachmentServiceOptions) {
    this.repo = new AgentAttachmentRepository(opts.db)
    this.storage = opts.storage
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
    await this.repo.reserveSessionCapacity(scope, input.data.byteLength, this.limits.maxSessionBytes)
    const id = createId('attachment')
    const storageKey = `agent-attachments/${scope.dramaId}/${scope.sessionId}/${id}`
    try {
      await this.storage.put(storageKey, input.data, input.mimeType)
      return await this.repo.insert({
        id,
        dramaId: scope.dramaId,
        userId: scope.userId,
        sessionId: scope.sessionId,
        storageKey,
        originalName: safeFilename(input.originalName),
        mimeType: input.mimeType,
        sizeBytes: input.data.byteLength,
        createdAt: Date.now(),
      })
    } catch (error) {
      await this.cleanupObject('attachment.upload.compensate', scope, storageKey)
      await this.releaseCapacity(scope, input.data.byteLength, storageKey)
      throw error
    }
  }

  async list(scope: AttachmentScope): Promise<AgentAttachment[]> {
    await this.repo.assertSession(scope)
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
    const { attachment, data } = await this.read(scope, id)
    // Proxy every backend so the final response, not a redirect, carries nosniff.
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
    const deleted = await this.repo.delete(scope, id)
    if (deleted) await this.releaseCapacity(scope, attachment.sizeBytes, attachment.storageKey)
    await this.cleanupObject('attachment.delete', scope, attachment.storageKey)
  }

  /** Scoped session delete plus best-effort object cleanup; idempotent. */
  async deleteForSession(scope: AttachmentScope): Promise<void> {
    const attachments = await this.repo.list(scope)
    await this.repo.deleteSession(scope)
    for (const attachment of attachments) {
      await this.cleanupObject('session.delete', scope, attachment.storageKey)
    }
  }

  private async cleanupObject(operation: string, scope: AttachmentScope, storageKey: string): Promise<void> {
    try {
      await this.storage.delete(storageKey)
    } catch (error) {
      console.error('[agent-attachments] storage cleanup failed', { operation, storageKey, scope, error })
    }
  }

  private async releaseCapacity(scope: AttachmentScope, bytes: number, storageKey: string): Promise<void> {
    try {
      await this.repo.releaseSessionCapacity(scope, bytes)
    } catch (error) {
      console.error('[agent-attachments] quota release failed', {
        operation: 'attachment.quota.release', storageKey, scope, error,
      })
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
