import { and, asc, desc, eq } from 'drizzle-orm'
import { createId } from '@dreamloom/script-core'
import type { UIMessage } from 'ai'
import type { Db } from '../db/index.js'
import { agentMessages, agentSessions } from '../db/schema.js'

export type AgentSessionDto = {
  id: string
  dramaId: string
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
    dramaId: row.dramaId,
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
  if (text && text.type === 'text') return text.text.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX)
  const file = firstUser?.parts.find((p) => p.type === 'file')
  return file && file.type === 'file' ? (file.filename ?? '附件').slice(0, TITLE_MAX) : ''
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
    dramaId: string,
    userId: string,
    opts: { provider?: string; model?: string } = {},
  ): Promise<AgentSessionDto> {
    const now = this.now()
    const row: SessionRow = {
      id: createId('pisession'),
      dramaId,
      userId,
      title: '',
      provider: opts.provider ?? null,
      model: opts.model ?? null,
      createdAt: now,
      updatedAt: now,
    }
    await this.db.insert(agentSessions).values(row)
    return toDto(row)
  }

  async list(dramaId: string, userId: string): Promise<AgentSessionDto[]> {
    const rows = await this.db
      .select()
      .from(agentSessions)
      .where(and(eq(agentSessions.dramaId, dramaId), eq(agentSessions.userId, userId)))
      .orderBy(desc(agentSessions.updatedAt))
    return rows.map(toDto)
  }

  async remove(dramaId: string, userId: string, sessionId: string): Promise<void> {
    await this.db
      .delete(agentSessions)
      .where(
        and(
          eq(agentSessions.dramaId, dramaId),
          eq(agentSessions.userId, userId),
          eq(agentSessions.id, sessionId),
        ),
      )
  }

  /** null when the session does not exist for this user in this drama. */
  async getMessages(dramaId: string, userId: string, sessionId: string): Promise<UIMessage[] | null> {
    const session = await this.getRow(dramaId, userId, sessionId)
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
      ...(r.metadataJson !== null ? { metadata: r.metadataJson as UIMessage['metadata'] } : {}),
    }))
  }

  /**
   * Overwrite-style write-back: the web client is the source of truth for a
   * session's messages (AI SDK `onFinish`). Returns false when the session
   * does not exist. Auto-titles an untitled session from the first user text.
   */
  async putMessages(dramaId: string, userId: string, sessionId: string, messages: UIMessage[]): Promise<boolean> {
    const session = await this.getRow(dramaId, userId, sessionId)
    if (!session) return false
    const now = this.now()
    // 顺序写(无显式事务):drizzle 的事务回调在 better-sqlite3 下必须同步、
    // 在 Postgres 下必须异步,无可移植形态,故摊平为逐条 await + 单语句批量插入。
    // 崩溃窗口自愈:客户端持有全量 transcript,下次 onFinish 写回即覆盖修复;
    // SaaS 落地时如需强原子性,在 Postgres 适配层包回异步事务。
    await this.db.delete(agentMessages).where(eq(agentMessages.sessionId, sessionId))
    if (messages.length > 0) {
      await this.db.insert(agentMessages).values(
        messages.map((m, i) => ({
          id: m.id,
          sessionId,
          role: m.role as 'user' | 'assistant' | 'system',
          partsJson: m.parts,
          metadataJson: m.metadata ?? null,
          createdAt: now + i, // preserve order on identical-ms writes
        })),
      )
    }
    await this.db
      .update(agentSessions)
      .set({
        ...(session.title === '' ? { title: deriveTitle(messages) } : {}),
        updatedAt: now,
      })
      .where(eq(agentSessions.id, sessionId))
    return true
  }

  private async getRow(dramaId: string, userId: string, sessionId: string): Promise<SessionRow | undefined> {
    return (
      await this.db
        .select()
        .from(agentSessions)
        .where(
          and(
            eq(agentSessions.dramaId, dramaId),
            eq(agentSessions.userId, userId),
            eq(agentSessions.id, sessionId),
          ),
        )
    )[0]
  }
}
