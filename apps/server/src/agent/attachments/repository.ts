import { and, asc, eq, sql } from 'drizzle-orm'
import type { UIMessage } from 'ai'
import type { Db } from '../../db/index.js'
import { agentAttachmentQuotaReservations, agentAttachments, agentMessages, agentSessions } from '../../db/schema.js'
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

  /**
   * Atomically accounts for pending and committed bytes. The conditional
   * upsert is the quota decision, so concurrent service instances cannot both
   * pass a separate read/check. Exactly maxSessionBytes remains valid.
   */
  async reserveSessionCapacity(
    scope: AttachmentScope,
    incomingBytes: number,
    maxSessionBytes: number,
  ): Promise<void> {
    if (incomingBytes > maxSessionBytes) {
      throw new AgentAttachmentError(413, 'ATTACHMENT_QUOTA_EXCEEDED', 'attachment exceeds the session storage quota')
    }
    const rows = await this.db
      .insert(agentAttachmentQuotaReservations)
      .values({ ...scope, reservedBytes: incomingBytes })
      .onConflictDoUpdate({
        target: agentAttachmentQuotaReservations.sessionId,
        set: { reservedBytes: sql`${agentAttachmentQuotaReservations.reservedBytes} + ${incomingBytes}` },
        where: and(
          eq(agentAttachmentQuotaReservations.workspaceId, scope.workspaceId),
          eq(agentAttachmentQuotaReservations.userId, scope.userId),
          sql`${agentAttachmentQuotaReservations.reservedBytes} + ${incomingBytes} <= ${maxSessionBytes}`,
        )!,
      })
      .returning({ sessionId: agentAttachmentQuotaReservations.sessionId })
    if (rows.length === 0) {
      throw new AgentAttachmentError(413, 'ATTACHMENT_QUOTA_EXCEEDED', 'attachment exceeds the session storage quota')
    }
  }

  async releaseSessionCapacity(scope: AttachmentScope, bytes: number): Promise<void> {
    await this.db
      .update(agentAttachmentQuotaReservations)
      .set({ reservedBytes: sql`${agentAttachmentQuotaReservations.reservedBytes} - ${bytes}` })
      .where(
        and(
          eq(agentAttachmentQuotaReservations.workspaceId, scope.workspaceId),
          eq(agentAttachmentQuotaReservations.userId, scope.userId),
          eq(agentAttachmentQuotaReservations.sessionId, scope.sessionId),
        ),
      )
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

  async delete(scope: AttachmentScope, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(agentAttachments)
      .where(and(scopeFilter(scope), eq(agentAttachments.id, id)))
      .returning({ id: agentAttachments.id })
    return rows.length === 1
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
