import { and, asc, desc, eq } from 'drizzle-orm'
import { createId } from '@dreamloom/script-core'
import type { UIMessage } from 'ai'
import type { Db } from '../db/index.js'
import { agentMessages, agentSessions } from '../db/schema.js'
import { SESSION_TITLE_MAX } from './session-title.js'

export type AgentSessionDto = {
  id: string
  dramaId: string
  title: string
  provider: string | null
  model: string | null
  pinnedAt: number | null
  archivedAt: number | null
  createdAt: number
  updatedAt: number
}

export type AgentSessionPatch = {
  title?: string
  pinned?: boolean
  archived?: boolean
}

type SessionRow = typeof agentSessions.$inferSelect

function toDto(row: SessionRow): AgentSessionDto {
  return {
    id: row.id,
    dramaId: row.dramaId,
    title: row.title,
    provider: row.provider,
    model: row.model,
    pinnedAt: row.pinnedAt,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/** First text of the first user message, truncated — the session's display title. */
function deriveTitle(messages: UIMessage[]): string {
  const firstUser = messages.find((m) => m.role === 'user')
  const text = firstUser?.parts.find((p) => p.type === 'text')
  if (text && text.type === 'text') {
    return text.text.replace(/\s+/g, ' ').trim().slice(0, SESSION_TITLE_MAX)
  }
  const file = firstUser?.parts.find((p) => p.type === 'file')
  return file && file.type === 'file' ? (file.filename ?? '附件').slice(0, SESSION_TITLE_MAX) : ''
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
      pinnedAt: null,
      archivedAt: null,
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
    return rows.map(toDto).sort((a, b) => {
      if (a.pinnedAt !== null && b.pinnedAt === null) return -1
      if (a.pinnedAt === null && b.pinnedAt !== null) return 1
      if (a.pinnedAt !== null && b.pinnedAt !== null) return b.pinnedAt - a.pinnedAt
      return b.updatedAt - a.updatedAt
    })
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

  async get(dramaId: string, userId: string, sessionId: string): Promise<AgentSessionDto | null> {
    const row = await this.getRow(dramaId, userId, sessionId)
    return row ? toDto(row) : null
  }

  /** Replace the display title; null when the session is not visible to this user. */
  async setTitle(
    dramaId: string,
    userId: string,
    sessionId: string,
    title: string,
  ): Promise<AgentSessionDto | null> {
    const session = await this.getRow(dramaId, userId, sessionId)
    if (!session) return null
    const normalized = title.slice(0, SESSION_TITLE_MAX)
    await this.db
      .update(agentSessions)
      .set({ title: normalized })
      .where(eq(agentSessions.id, sessionId))
    return { ...toDto(session), title: normalized }
  }

  /** Rename, pin/unpin, or archive/unarchive a session. */
  async update(
    dramaId: string,
    userId: string,
    sessionId: string,
    patch: AgentSessionPatch,
  ): Promise<AgentSessionDto | null> {
    const session = await this.getRow(dramaId, userId, sessionId)
    if (!session) return null
    const now = this.now()
    const next = {
      ...(patch.title !== undefined ? { title: patch.title.slice(0, SESSION_TITLE_MAX) } : {}),
      ...(patch.pinned !== undefined ? { pinnedAt: patch.pinned ? now : null } : {}),
      ...(patch.archived !== undefined ? { archivedAt: patch.archived ? now : null } : {}),
    }
    if (Object.keys(next).length === 0) return toDto(session)
    await this.db.update(agentSessions).set(next).where(eq(agentSessions.id, sessionId))
    return { ...toDto(session), ...next }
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
