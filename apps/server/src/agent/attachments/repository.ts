import { and, asc, eq } from 'drizzle-orm'
import type { UIMessage } from 'ai'
import type { Db } from '../../db/index.js'
import { agentAttachments, agentMessages, agentSessions } from '../../db/schema.js'
import { AgentAttachmentError, type AgentAttachment, type AttachmentScope } from './types.js'

type AttachmentInsert = typeof agentAttachments.$inferInsert

function scopeFilter(scope: AttachmentScope) {
  return and(
    eq(agentAttachments.workspaceId, scope.workspaceId),
    eq(agentAttachments.userId, scope.userId),
    eq(agentAttachments.sessionId, scope.sessionId),
  )
}

/**
 * Metadata persistence for agent attachments. All queries are scoped by
 * workspace + user + session; portable Drizzle only (no raw SQL, no
 * driver-specific terminators). Reference checks against persisted message
 * parts happen in JS (see references.ts), never via JSON SQL functions.
 */
export class AgentAttachmentRepository {
  constructor(private db: Db) {}

  async assertSession(scope: AttachmentScope): Promise<void> {
    const row = await this.getSessionRow(scope)
    if (!row) throw new AgentAttachmentError(404, 'SESSION_NOT_FOUND', 'agent session not found')
  }

  /** Rejects when the session's existing bytes plus the incoming file reach the quota. */
  async assertSessionCapacity(
    scope: AttachmentScope,
    incomingBytes: number,
    maxSessionBytes: number,
  ): Promise<void> {
    const rows = await this.db
      .select({ sizeBytes: agentAttachments.sizeBytes })
      .from(agentAttachments)
      .where(scopeFilter(scope))
    const total = rows.reduce((sum, row) => sum + row.sizeBytes, 0)
    if (total + incomingBytes >= maxSessionBytes) {
      throw new AgentAttachmentError(413, 'ATTACHMENT_QUOTA_EXCEEDED', 'attachment exceeds the session storage quota')
    }
  }

  async insert(row: AttachmentInsert): Promise<AgentAttachment> {
    return (await this.db.insert(agentAttachments).values(row).returning())[0]!
  }

  async list(scope: AttachmentScope): Promise<AgentAttachment[]> {
    return this.db
      .select()
      .from(agentAttachments)
      .where(scopeFilter(scope))
      .orderBy(asc(agentAttachments.createdAt))
  }

  async get(scope: AttachmentScope, id: string): Promise<AgentAttachment | undefined> {
    return (
      await this.db
        .select()
        .from(agentAttachments)
        .where(and(scopeFilter(scope), eq(agentAttachments.id, id)))
    )[0]
  }

  async delete(scope: AttachmentScope, id: string): Promise<void> {
    await this.db
      .delete(agentAttachments)
      .where(and(scopeFilter(scope), eq(agentAttachments.id, id)))
  }

  /** Scoped session delete — cascades to messages and attachment rows. */
  async deleteSession(scope: AttachmentScope): Promise<void> {
    await this.db
      .delete(agentSessions)
      .where(
        and(
          eq(agentSessions.workspaceId, scope.workspaceId),
          eq(agentSessions.userId, scope.userId),
          eq(agentSessions.id, scope.sessionId),
        ),
      )
  }

  /** Persisted transcript of the scoped session ([] when it does not exist). */
  async getSessionMessages(scope: AttachmentScope): Promise<UIMessage[]> {
    const session = await this.getSessionRow(scope)
    if (!session) return []
    const rows = await this.db
      .select()
      .from(agentMessages)
      .where(eq(agentMessages.sessionId, scope.sessionId))
      .orderBy(asc(agentMessages.createdAt))
    return rows.map((row) => ({
      id: row.id,
      role: row.role,
      parts: row.partsJson as UIMessage['parts'],
    }))
  }

  private async getSessionRow(scope: AttachmentScope) {
    return (
      await this.db
        .select()
        .from(agentSessions)
        .where(
          and(
            eq(agentSessions.workspaceId, scope.workspaceId),
            eq(agentSessions.userId, scope.userId),
            eq(agentSessions.id, scope.sessionId),
          ),
        )
    )[0]
  }
}
