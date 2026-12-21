import { and, asc, desc, eq, exists } from 'drizzle-orm'
import { createId } from '@dreamloom/script-core'
import type { UIMessage } from 'ai'
import type { AgentModelSelection } from '@dreamloom/agent-runtime'
import { writeDbBatch, type Db } from '../db/index.js'
import { agentMessages, agentSessions } from '../db/schema.js'
import { SESSION_TITLE_MAX } from '@dreamloom/agent-runtime/agent/session-title'

export type AgentSessionDto = {
  id: string
  dramaId: string
  title: string
  provider: string | null
  model: string | null
  modelSelection: AgentModelSelection | null
  pinnedAt: number | null
  archivedAt: number | null
  createdAt: number
  updatedAt: number
}

export type AgentSessionPatch = {
  title?: string
  pinned?: boolean
  archived?: boolean
  modelSelection?: AgentModelSelection | null
}

type SessionRow = typeof agentSessions.$inferSelect

function toDto(row: SessionRow): AgentSessionDto {
  return {
    id: row.id,
    dramaId: row.dramaId,
    title: row.title,
    provider: row.provider,
    model: row.model,
    modelSelection: row.modelOverride && row.provider && row.model
      ? { provider: row.provider, model: row.model }
      : null,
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
    opts: { provider?: string; model?: string; modelSelection?: AgentModelSelection | null } = {},
  ): Promise<AgentSessionDto> {
    const now = this.now()
    const row: SessionRow = {
      id: createId('pisession'),
      dramaId,
      userId,
      title: '',
      provider: opts.modelSelection?.provider ?? opts.provider ?? null,
      model: opts.modelSelection?.model ?? opts.model ?? null,
      modelOverride: Boolean(opts.modelSelection),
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

  async update(
    dramaId: string,
    userId: string,
    sessionId: string,
    patch: AgentSessionPatch,
  ): Promise<AgentSessionDto | null> {
    const scope = this.sessionScope(dramaId, userId, sessionId)
    for (;;) {
      const session = await this.getRow(dramaId, userId, sessionId)
      if (!session) return null
      const now = Math.max(this.now(), session.updatedAt + 1)
      const next = {
        ...(patch.title !== undefined ? { title: patch.title.slice(0, SESSION_TITLE_MAX) } : {}),
        ...(patch.pinned !== undefined ? { pinnedAt: patch.pinned ? now : null } : {}),
        ...(patch.archived !== undefined ? { archivedAt: patch.archived ? now : null } : {}),
        ...(patch.modelSelection !== undefined ? {
          provider: patch.modelSelection?.provider ?? null,
          model: patch.modelSelection?.model ?? null,
          modelOverride: patch.modelSelection !== null,
        } : {}),
      }
      if (Object.keys(next).length === 0) return toDto(session)
      const [updated] = await this.db.update(agentSessions).set(next)
        .where(and(scope, eq(agentSessions.updatedAt, session.updatedAt))).returning()
      if (updated) return toDto(updated)
    }
  }

  /** null when the session does not exist for this user in this drama. */
  async getMessages(dramaId: string, userId: string, sessionId: string): Promise<UIMessage[] | null> {
    return (await this.readTranscript(dramaId, userId, sessionId))?.messages ?? null
  }

  async readTranscript(
    dramaId: string, userId: string, sessionId: string, afterVersion?: number,
  ): Promise<{ version: number; messages?: UIMessage[] } | null> {
    const scope = this.sessionScope(dramaId, userId, sessionId)
    if (afterVersion !== undefined) {
      const [session] = await this.db.select({ version: agentSessions.updatedAt }).from(agentSessions).where(scope)
      if (!session || session.version === afterVersion) return session ?? null
    }
    const rows = await this.db
      .select({ version: agentSessions.updatedAt, message: agentMessages })
      .from(agentSessions)
      .leftJoin(agentMessages, eq(agentMessages.sessionId, agentSessions.id))
      .where(scope)
      .orderBy(asc(agentMessages.createdAt))
    const first = rows[0]
    if (!first) return null
    const messages: UIMessage[] = rows.flatMap(({ message: r }) => r ? [{
      id: r.id,
      role: r.role,
      parts: r.partsJson as UIMessage['parts'],
      ...(r.metadataJson !== null ? { metadata: r.metadataJson as UIMessage['metadata'] } : {}),
    }] : [])
    return { version: first.version, messages }
  }

  /**
   * Atomically replace the transcript and update session metadata.
   * Returns false when the session does not exist in the given scope.
   */
  async putMessages(dramaId: string, userId: string, sessionId: string, messages: UIMessage[], version?: number): Promise<boolean> {
    return (await this.replaceTranscript(dramaId, userId, sessionId, messages, version)) !== undefined
  }

  async replaceTranscript(dramaId: string, userId: string, sessionId: string, messages: UIMessage[], version?: number): Promise<number | undefined> {
    const scope = this.sessionScope(dramaId, userId, sessionId)
    for (;;) {
      const session = await this.getRow(dramaId, userId, sessionId)
      if (!session || (version !== undefined && session.updatedAt !== version)) return undefined
      const now = Math.max(this.now(), session.updatedAt + 1)
      const updateVersion = this.db.update(agentSessions).set({ updatedAt: now })
        .where(and(scope, eq(agentSessions.updatedAt, session.updatedAt)))
        .returning({ id: agentSessions.id })
      const saved = await writeDbBatch(this.db, updateVersion, [
        this.db.delete(agentMessages).where(eq(agentMessages.sessionId, sessionId)),
        ...(messages.length ? [this.db.insert(agentMessages).values(
          messages.map((message, index) => ({
            id: message.id,
            sessionId,
            role: message.role,
            partsJson: message.parts,
            metadataJson: message.metadata ?? null,
            createdAt: now + index,
          })),
        )] : []),
        ...(session.title === '' ? [
          this.db.update(agentSessions).set({ title: deriveTitle(messages) }).where(and(scope, eq(agentSessions.title, ''))),
        ] : []),
      ])
      if (saved) return now
      if (version !== undefined) return undefined
    }
  }

  async updateAssistantMessage(dramaId: string, userId: string, sessionId: string, message: UIMessage): Promise<boolean> {
    const session = await this.getRow(dramaId, userId, sessionId)
    if (!session || message.role !== 'assistant') return false
    const messageScope = and(
      eq(agentMessages.id, message.id),
      eq(agentMessages.sessionId, sessionId),
      eq(agentMessages.role, 'assistant'),
    )
    const updateVersion = this.db.update(agentSessions)
      .set({ updatedAt: Math.max(this.now(), session.updatedAt + 1) })
      .where(and(
        this.sessionScope(dramaId, userId, sessionId),
        eq(agentSessions.updatedAt, session.updatedAt),
        exists(this.db.select({ id: agentMessages.id }).from(agentMessages).where(messageScope)),
      ))
      .returning({ id: agentSessions.id })
    return writeDbBatch(this.db, updateVersion, [
      this.db.update(agentMessages).set({ partsJson: message.parts, metadataJson: message.metadata ?? null }).where(messageScope),
    ])
  }

  private sessionScope(dramaId: string, userId: string, sessionId: string) {
    return and(eq(agentSessions.dramaId, dramaId), eq(agentSessions.userId, userId), eq(agentSessions.id, sessionId))
  }

  private async getRow(dramaId: string, userId: string, sessionId: string): Promise<SessionRow | undefined> {
    return (
      await this.db
        .select()
        .from(agentSessions)
        .where(this.sessionScope(dramaId, userId, sessionId))
    )[0]
  }
}
