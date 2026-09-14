import { and, asc, desc, eq } from 'drizzle-orm'
import { createId } from '@dreamloom/script-core'
import type { UIMessage } from 'ai'
import type { Db } from '../db/index.js'
import { agentMessages, agentSessions } from '../db/schema.js'

export type AgentSessionDto = {
  id: string
  workspaceId: string
  title: string
  provider: string | null
  model: string | null
  createdAt: number
  updatedAt: number
}

type SessionRow = typeof agentSessions.$inferSelect

const TITLE_MAX = 30

function toDto(row: SessionRow): AgentSessionDto {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    title: row.title,
    provider: row.provider,
    model: row.model,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/** First text of the first user message, truncated — the session's display title. */
function deriveTitle(messages: UIMessage[]): string {
  const firstUser = messages.find((m) => m.role === 'user')
  const text = firstUser?.parts.find((p) => p.type === 'text')
  return text && text.type === 'text' ? text.text.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX) : ''
}

export class AgentSessionsStore {
  /** Monotonic clock: back-to-back writes in the same millisecond must still
   *  order deterministically by createdAt/updatedAt. */
  private lastTs = 0

  constructor(private db: Db) {}

  private now(): number {
    this.lastTs = Math.max(Date.now(), this.lastTs + 1)
    return this.lastTs
  }

  async create(
    workspaceId: string,
    opts: { provider?: string; model?: string } = {},
  ): Promise<AgentSessionDto> {
    const now = this.now()
    const row: SessionRow = {
      id: createId('pisession'),
      workspaceId,
      title: '',
      provider: opts.provider ?? null,
      model: opts.model ?? null,
      createdAt: now,
      updatedAt: now,
    }
    await this.db.insert(agentSessions).values(row)
    return toDto(row)
  }

  async list(workspaceId: string): Promise<AgentSessionDto[]> {
    const rows = await this.db
      .select()
      .from(agentSessions)
      .where(eq(agentSessions.workspaceId, workspaceId))
      .orderBy(desc(agentSessions.updatedAt))
    return rows.map(toDto)
  }

  async remove(workspaceId: string, sessionId: string): Promise<void> {
    await this.db
      .delete(agentSessions)
      .where(and(eq(agentSessions.workspaceId, workspaceId), eq(agentSessions.id, sessionId)))
  }

  /** null when the session does not exist in this workspace. */
  async getMessages(workspaceId: string, sessionId: string): Promise<UIMessage[] | null> {
    const session = await this.getRow(workspaceId, sessionId)
    if (!session) return null
    const rows = await this.db
      .select()
      .from(agentMessages)
      .where(eq(agentMessages.sessionId, sessionId))
      .orderBy(asc(agentMessages.createdAt))
    return rows.map((r) => ({
      id: r.id,
      role: r.role,
      parts: r.partsJson as UIMessage['parts'],
    }))
  }

  /**
   * Overwrite-style write-back: the web client is the source of truth for a
   * session's messages (AI SDK `onFinish`). Returns false when the session
   * does not exist. Auto-titles an untitled session from the first user text.
   */
  async putMessages(workspaceId: string, sessionId: string, messages: UIMessage[]): Promise<boolean> {
    const session = await this.getRow(workspaceId, sessionId)
    if (!session) return false
    const now = this.now()
    this.db.transaction((tx) => {
      tx.delete(agentMessages).where(eq(agentMessages.sessionId, sessionId)).run()
      for (const [i, m] of messages.entries()) {
        tx.insert(agentMessages)
          .values({
            id: m.id,
            sessionId,
            role: m.role as 'user' | 'assistant' | 'system',
            partsJson: m.parts,
            createdAt: now + i, // preserve order on identical-ms writes
          })
          .run()
      }
      tx.update(agentSessions)
        .set({
          ...(session.title === '' ? { title: deriveTitle(messages) } : {}),
          updatedAt: now,
        })
        .where(eq(agentSessions.id, sessionId))
        .run()
    })
    return true
  }

  private async getRow(workspaceId: string, sessionId: string): Promise<SessionRow | undefined> {
    return (
      await this.db
        .select()
        .from(agentSessions)
        .where(and(eq(agentSessions.workspaceId, workspaceId), eq(agentSessions.id, sessionId)))
    )[0]
  }
}
