import { and, asc, desc, eq, gt, gte, inArray, lte, or } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { Db } from '../db/index.js'
import {
  agentMessages,
  agentSessions,
  scriptEditBatch,
  scriptEditEvent,
} from '../db/schema.js'
import { requireTenant } from '../tenancy.js'

// 契约见 docs(web 侧 Task 6 直接消费这些形状):批次不含事件正文,
// 事件携带其批次元数据,因此重建只需一次 GET /history/events 往返。
type HistorySource = 'manual' | 'quick-action' | 'agent' | 'revert'
type HistoryKind = 'insert' | 'update' | 'delete'

type HistoryBatchSummaryDto = {
  id: string
  episodeId: string
  source: HistorySource
  instruction: string | null
  agentMessageId: string | null
  toolName: string | null
  revertOf: string | null
  baseVersion: string
  version: string
  complete: boolean
  startedAt: number
  finishedAt: number
  blockCount: number
}

type HistoryEventDto = {
  id: string
  batchId: string
  episodeId: string
  blockId: string
  sceneId: string | null
  kind: HistoryKind
  beforeJson: string | null
  afterJson: string | null
  sequence: number
  source: HistorySource
  batchStartedAt: number
  instruction: string | null
  agentMessageId: string | null
  toolName: string | null
  revertOf: string | null
}

type BatchRow = typeof scriptEditBatch.$inferSelect
type EventRow = typeof scriptEditEvent.$inferSelect

type ParsedEvent = {
  id: string
  blockId: string
  sceneId: string | null
  kind: HistoryKind
  beforeJson: string | null
  afterJson: string | null
  sequence: number
}

type ParsedBatch = {
  id: string
  episodeId: string
  source: HistorySource
  instruction: string | null
  agentMessageId: string | null
  toolName: string | null
  revertOf: string | null
  baseVersion: string
  version: string
  complete: boolean
  startedAt: number
  finishedAt: number
  events: ParsedEvent[]
}

const SOURCES: readonly HistorySource[] = ['manual', 'quick-action', 'agent', 'revert']
const KINDS: readonly HistoryKind[] = ['insert', 'update', 'delete']

function invalidBody(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: { code: 'INVALID_BODY', message } })
}

function invalidQuery(reply: FastifyReply, message: string) {
  return reply.code(400).send({ error: { code: 'INVALID_QUERY', message } })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isSource(value: unknown): value is HistorySource {
  return SOURCES.includes(value as HistorySource)
}

function isKind(value: unknown): value is HistoryKind {
  return KINDS.includes(value as HistoryKind)
}

/** 可空字符串字段:`null` / 缺省 → null;其它非字符串一律拒绝。 */
function optionalString(
  value: unknown,
): { ok: true; value: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, value: null }
  if (typeof value !== 'string') return { ok: false }
  return { ok: true, value }
}

function parseEvent(raw: unknown): { ok: true; value: ParsedEvent } | { ok: false; message: string } {
  if (!isRecord(raw)) return { ok: false, message: 'event entries must be objects' }
  if (!isNonEmptyString(raw['id']) || !isNonEmptyString(raw['blockId'])) {
    return { ok: false, message: 'event id/blockId are required' }
  }
  if (!isKind(raw['kind'])) return { ok: false, message: 'invalid event kind' }
  const sceneId = optionalString(raw['sceneId'])
  const beforeJson = optionalString(raw['beforeJson'])
  const afterJson = optionalString(raw['afterJson'])
  if (!sceneId.ok || !beforeJson.ok || !afterJson.ok) {
    return { ok: false, message: 'event sceneId/beforeJson/afterJson must be strings or null' }
  }
  // sequence 缺省为 0:老客户端不上报顺序时行为与迁移前一致。
  const sequence = raw['sequence'] === undefined ? 0 : raw['sequence']
  if (typeof sequence !== 'number' || !Number.isInteger(sequence) || sequence < 0) {
    return { ok: false, message: 'event sequence must be a non-negative integer' }
  }
  return {
    ok: true,
    value: {
      id: raw['id'],
      blockId: raw['blockId'],
      sceneId: sceneId.value,
      kind: raw['kind'],
      beforeJson: beforeJson.value,
      afterJson: afterJson.value,
      sequence,
    },
  }
}

function parseBatch(raw: unknown): { ok: true; value: ParsedBatch } | { ok: false; message: string } {
  if (!isRecord(raw)) return { ok: false, message: 'batch entries must be objects' }
  if (
    !isNonEmptyString(raw['id']) ||
    !isNonEmptyString(raw['episodeId']) ||
    !isNonEmptyString(raw['baseVersion']) ||
    !isNonEmptyString(raw['version'])
  ) {
    return { ok: false, message: 'batch id/episodeId/baseVersion/version are required' }
  }
  if (!isSource(raw['source'])) return { ok: false, message: 'invalid batch source' }
  if (typeof raw['startedAt'] !== 'number' || !Number.isFinite(raw['startedAt'])) {
    return { ok: false, message: 'startedAt must be a number' }
  }
  if (typeof raw['finishedAt'] !== 'number' || !Number.isFinite(raw['finishedAt'])) {
    return { ok: false, message: 'finishedAt must be a number' }
  }
  if (raw['complete'] !== undefined && typeof raw['complete'] !== 'boolean') {
    return { ok: false, message: 'complete must be a boolean' }
  }
  if (!Array.isArray(raw['events'])) return { ok: false, message: 'events must be an array' }
  const instruction = optionalString(raw['instruction'])
  const agentMessageId = optionalString(raw['agentMessageId'])
  const toolName = optionalString(raw['toolName'])
  const revertOf = optionalString(raw['revertOf'])
  if (!instruction.ok || !agentMessageId.ok || !toolName.ok || !revertOf.ok) {
    return { ok: false, message: 'batch instruction/agentMessageId/toolName/revertOf must be strings or null' }
  }
  const events: ParsedEvent[] = []
  for (const entry of raw['events']) {
    const parsed = parseEvent(entry)
    if (!parsed.ok) return { ok: false, message: parsed.message }
    events.push(parsed.value)
  }
  return {
    ok: true,
    value: {
      id: raw['id'],
      episodeId: raw['episodeId'],
      source: raw['source'],
      instruction: instruction.value === null ? null : instruction.value.slice(0, 2000),
      agentMessageId: agentMessageId.value,
      toolName: toolName.value,
      revertOf: revertOf.value,
      baseVersion: raw['baseVersion'],
      version: raw['version'],
      complete: raw['complete'] !== false,
      startedAt: raw['startedAt'],
      finishedAt: raw['finishedAt'],
      events,
    },
  }
}

function toBatchSummary(row: BatchRow, blockCount: number): HistoryBatchSummaryDto {
  return {
    id: row.id,
    episodeId: row.episodeId,
    source: row.source as HistorySource,
    instruction: row.instruction,
    agentMessageId: row.agentMessageId,
    toolName: row.toolName,
    revertOf: row.revertOf,
    baseVersion: row.baseVersion,
    version: row.version,
    complete: row.complete,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    blockCount,
  }
}

function toEventDto(row: EventRow, batch: BatchRow): HistoryEventDto {
  return {
    id: row.id,
    batchId: row.batchId,
    episodeId: row.episodeId,
    blockId: row.blockId,
    sceneId: row.sceneId,
    kind: row.kind as HistoryKind,
    beforeJson: row.beforeJson,
    afterJson: row.afterJson,
    sequence: row.sequence,
    source: batch.source as HistorySource,
    batchStartedAt: batch.startedAt,
    instruction: batch.instruction,
    agentMessageId: batch.agentMessageId,
    toolName: batch.toolName,
    revertOf: batch.revertOf,
  }
}

/** 可选数值型 query 参数:缺省/空串 → undefined;非有限数字 → 校验失败。 */
function parseQueryNumber(
  raw: string | undefined,
): { ok: true; value: number | undefined } | { ok: false } {
  if (raw === undefined || raw === '') return { ok: true, value: undefined }
  const value = Number(raw)
  if (!Number.isFinite(value)) return { ok: false }
  return { ok: true, value }
}

const DEFAULT_PAGE_LIMIT = 200
const MAX_PAGE_LIMIT = 500
/** The transcript only keeps a short Recent-change strip; loading more is wasted. */
const SESSION_CHANGE_LIMIT = 20

/** `limit`:缺省 200,越界夹到 1..500;非整数视为畸形参数。 */
function parsePageLimit(raw: string | undefined): { ok: true; value: number } | { ok: false } {
  if (raw === undefined || raw === '') return { ok: true, value: DEFAULT_PAGE_LIMIT }
  const value = Number(raw)
  if (!Number.isInteger(value)) return { ok: false }
  return { ok: true, value: Math.min(MAX_PAGE_LIMIT, Math.max(1, value)) }
}

/** 批次页的排序键。keyset 翻页靠它定位,不需要 OFFSET。 */
type BatchCursor = { startedAt: number; batchId: string }

function formatBatchCursor(batch: { startedAt: number; id: string }): string {
  return `${batch.startedAt}:${batch.id}`
}

/**
 * `<startedAt>:<batchId>`。batch id 里允许出现 `:`,所以在第一个 `:` 处切开。
 * 格式不对一律当畸形参数,不静默从头开始翻(那样会重复下发已看过的批次)。
 */
function parseBatchCursor(
  raw: string | undefined,
): { ok: true; value: BatchCursor | null } | { ok: false } {
  if (raw === undefined || raw === '') return { ok: true, value: null }
  const separator = raw.indexOf(':')
  if (separator <= 0) return { ok: false }
  const batchId = raw.slice(separator + 1)
  const startedAt = Number(raw.slice(0, separator))
  if (!Number.isInteger(startedAt) || batchId.length === 0) return { ok: false }
  return { ok: true, value: { startedAt, batchId } }
}

/**
 * 取一页批次:先按 (startedAt, id) keyset 排掉游标之前的行,再多取一行判断
 * 是否还有下一页。返回的 rows 永远不超过 limit,所以下游的 `inArray` 有界。
 */
async function selectBatchPage(
  db: Db,
  conditions: SQL[],
  cursor: BatchCursor | null,
  limit: number,
): Promise<{ rows: BatchRow[]; nextCursor: string | null }> {
  const scoped = [...conditions]
  if (cursor) {
    const afterCursor = or(
      gt(scriptEditBatch.startedAt, cursor.startedAt),
      and(
        eq(scriptEditBatch.startedAt, cursor.startedAt),
        gt(scriptEditBatch.id, cursor.batchId),
      ),
    )
    if (afterCursor) scoped.push(afterCursor)
  }
  const rows = await db
    .select()
    .from(scriptEditBatch)
    .where(and(...scoped))
    .orderBy(asc(scriptEditBatch.startedAt), asc(scriptEditBatch.id))
    .limit(limit + 1)
  const hasMore = rows.length > limit
  const page = hasMore ? rows.slice(0, limit) : rows
  const last = page[page.length - 1]
  return { rows: page, nextCursor: hasMore && last ? formatBatchCursor(last) : null }
}

export function historyRoutes(app: FastifyInstance): void {
  const db = app.db

  // POST /api/dramas/:dramaId/history/batches —— 按 batch.id 幂等覆盖:
  // 同 id 重放替换批次元数据与全部事件,不产生重复行。
  app.post('/api/dramas/:dramaId/history/batches', async (request, reply) => {
    const { dramaId, userId } = requireTenant(request)
    const body = request.body
    if (!isRecord(body) || !Array.isArray(body['batches'])) {
      return invalidBody(reply, 'batches must be an array')
    }
    const parsed: ParsedBatch[] = []
    const batchIds = new Set<string>()
    const eventIds = new Set<string>()
    for (const raw of body['batches']) {
      const result = parseBatch(raw)
      if (!result.ok) return invalidBody(reply, result.message)
      const batch = result.value
      if (batchIds.has(batch.id)) return invalidBody(reply, `duplicate batch id: ${batch.id}`)
      batchIds.add(batch.id)
      for (const event of batch.events) {
        if (eventIds.has(event.id)) return invalidBody(reply, `duplicate event id: ${event.id}`)
        eventIds.add(event.id)
      }
      parsed.push(batch)
    }

    // 事件 id 是全局主键,凡是本请求的 scoped delete 清不掉、插入时必然撞主键的行,
    // 一律先转成 409。这一步必须排在所有写入之前 —— 否则单批次 409 会留下幽灵批次行
    // (blockCount: 0 出现在 GET /history/batches)。
    if (eventIds.size > 0) {
      const existingEvents = await db
        .select({
          id: scriptEditEvent.id,
          dramaId: scriptEditEvent.dramaId,
          batchId: scriptEditEvent.batchId,
        })
        .from(scriptEditEvent)
        .where(inArray(scriptEditEvent.id, [...eventIds]))
      const clashes = existingEvents.filter(
        (row) => row.dramaId !== dramaId || !batchIds.has(row.batchId),
      )
      if (clashes.length > 0) {
        // 两种原因的区分:冲突事件所在批次若正是本请求要写的批次、且该批次属于别的剧目,
        // 根因是批次 id 被跨剧目占用(BATCH_NOT_OWNED);否则是事件 id 在本剧目内被
        // 其它批次占用、或事件本身属于别的剧目(EVENT_ID_CONFLICT)。
        const owningBatches = await db
          .select({ id: scriptEditBatch.id, dramaId: scriptEditBatch.dramaId })
          .from(scriptEditBatch)
          .where(
            inArray(scriptEditBatch.id, [...new Set(clashes.map((row) => row.batchId))]),
          )
        const foreignBatchIds = new Set(
          owningBatches.filter((row) => row.dramaId !== dramaId).map((row) => row.id),
        )
        const hijacked = clashes.find(
          (row) => batchIds.has(row.batchId) && foreignBatchIds.has(row.batchId),
        )
        if (hijacked) {
          return reply.code(409).send({
            error: {
              code: 'BATCH_NOT_OWNED',
              message: `batch ${hijacked.batchId} belongs to another drama`,
            },
          })
        }
        return reply.code(409).send({
          error: {
            code: 'EVENT_ID_CONFLICT',
            message: `event ${clashes[0]!.id} already exists outside this batch`,
          },
        })
      }
    }

    // 与 entities.ts 的 props / worldbuilding-settings 同理:setWhere 让冲突分支只在
    // 该 id 属于本剧目时生效,返回空行即跨剧目抢占 → 409,无竞态窗口。
    // 这里是归属的权威裁决(上面的预检只是把常见情形提前成无写入的 409,
    // 并发抢占仍由 returning 的空结果兜住)。
    for (const batch of parsed) {
      const written = await db
        .insert(scriptEditBatch)
        .values({
          id: batch.id,
          dramaId,
          userId,
          episodeId: batch.episodeId,
          source: batch.source,
          instruction: batch.instruction,
          agentMessageId: batch.agentMessageId,
          toolName: batch.toolName,
          revertOf: batch.revertOf,
          baseVersion: batch.baseVersion,
          version: batch.version,
          complete: batch.complete,
          startedAt: batch.startedAt,
          finishedAt: batch.finishedAt,
        })
        .onConflictDoUpdate({
          target: scriptEditBatch.id,
          set: {
            episodeId: batch.episodeId,
            source: batch.source,
            instruction: batch.instruction,
            agentMessageId: batch.agentMessageId,
            toolName: batch.toolName,
            revertOf: batch.revertOf,
            baseVersion: batch.baseVersion,
            version: batch.version,
            complete: batch.complete,
            startedAt: batch.startedAt,
            finishedAt: batch.finishedAt,
          },
          setWhere: eq(scriptEditBatch.dramaId, dramaId),
        })
        .returning({ id: scriptEditBatch.id })
      if (written.length === 0) {
        return reply.code(409).send({
          error: { code: 'BATCH_NOT_OWNED', message: `batch ${batch.id} belongs to another drama` },
        })
      }
    }

    // 覆盖前先清空这些批次已有的全部事件(一次查完,避免重放时事件 id
    // 在同一请求的多个批次之间撞主键),删除同样限定本剧目。
    if (batchIds.size > 0) {
      await db.delete(scriptEditEvent).where(
        and(
          inArray(scriptEditEvent.batchId, [...batchIds]),
          eq(scriptEditEvent.dramaId, dramaId),
        ),
      )
    }

    for (const batch of parsed) {
      if (batch.events.length > 0) {
        await db.insert(scriptEditEvent).values(
          batch.events.map((event) => ({
            id: event.id,
            dramaId,
            userId,
            batchId: batch.id,
            episodeId: batch.episodeId,
            sceneId: event.sceneId,
            blockId: event.blockId,
            kind: event.kind,
            beforeJson: event.beforeJson,
            afterJson: event.afterJson,
            sequence: event.sequence,
          })),
        )
      }
    }
    return reply.code(204).send()
  })

  // GET /api/dramas/:dramaId/history/batches?episodeId&from&to&limit&cursor ——
  // 批次列表,不含事件正文(只给 blockCount),按 (startedAt, id) 升序分页。
  app.get('/api/dramas/:dramaId/history/batches', async (request, reply) => {
    const { dramaId } = requireTenant(request)
    const query = request.query as {
      episodeId?: string
      from?: string
      to?: string
      limit?: string
      cursor?: string
    }
    if (!isNonEmptyString(query.episodeId)) return invalidQuery(reply, 'episodeId is required')
    const from = parseQueryNumber(query.from)
    const to = parseQueryNumber(query.to)
    if (!from.ok) return invalidQuery(reply, 'from must be a number')
    if (!to.ok) return invalidQuery(reply, 'to must be a number')
    const limit = parsePageLimit(query.limit)
    if (!limit.ok) return invalidBody(reply, 'limit must be an integer')
    const cursor = parseBatchCursor(query.cursor)
    if (!cursor.ok) return invalidBody(reply, 'cursor must be <startedAt>:<batchId>')

    const conditions: SQL[] = [
      eq(scriptEditBatch.dramaId, dramaId),
      eq(scriptEditBatch.episodeId, query.episodeId),
    ]
    if (from.value !== undefined) conditions.push(gte(scriptEditBatch.startedAt, from.value))
    if (to.value !== undefined) conditions.push(lte(scriptEditBatch.startedAt, to.value))
    const { rows, nextCursor } = await selectBatchPage(db, conditions, cursor.value, limit.value)

    const counts = new Map<string, number>()
    if (rows.length > 0) {
      const events = await db
        .select({ batchId: scriptEditEvent.batchId })
        .from(scriptEditEvent)
        .where(
          and(
            inArray(scriptEditEvent.batchId, rows.map((row) => row.id)),
            eq(scriptEditEvent.dramaId, dramaId),
          ),
        )
      for (const event of events) counts.set(event.batchId, (counts.get(event.batchId) ?? 0) + 1)
    }

    return {
      batches: rows.map((row) => toBatchSummary(row, counts.get(row.id) ?? 0)),
      nextCursor,
    }
  })

  // GET /api/dramas/:dramaId/history/events?episodeId&from&limit&cursor —— 供版本重建:
  // 返回 startedAt >= from 的批次内全部事件(自带批次元数据),按批次分页。
  app.get('/api/dramas/:dramaId/history/events', async (request, reply) => {
    const { dramaId } = requireTenant(request)
    const query = request.query as {
      episodeId?: string
      from?: string
      limit?: string
      cursor?: string
    }
    if (!isNonEmptyString(query.episodeId)) return invalidQuery(reply, 'episodeId is required')
    const from = parseQueryNumber(query.from)
    if (!from.ok) return invalidQuery(reply, 'from must be a number')
    const limit = parsePageLimit(query.limit)
    if (!limit.ok) return invalidBody(reply, 'limit must be an integer')
    const cursor = parseBatchCursor(query.cursor)
    if (!cursor.ok) return invalidBody(reply, 'cursor must be <startedAt>:<batchId>')

    const conditions: SQL[] = [
      eq(scriptEditBatch.dramaId, dramaId),
      eq(scriptEditBatch.episodeId, query.episodeId),
    ]
    if (from.value !== undefined) conditions.push(gte(scriptEditBatch.startedAt, from.value))
    const { rows: batches, nextCursor } = await selectBatchPage(
      db,
      conditions,
      cursor.value,
      limit.value,
    )
    if (batches.length === 0) return { events: [], nextCursor: null }

    const byId = new Map(batches.map((batch) => [batch.id, batch]))
    const rows = await db
      .select()
      .from(scriptEditEvent)
      .where(
        and(
          inArray(scriptEditEvent.batchId, batches.map((batch) => batch.id)),
          eq(scriptEditEvent.dramaId, dramaId),
        ),
      )
      .orderBy(asc(scriptEditEvent.sequence), asc(scriptEditEvent.id))
    const events = rows
      .flatMap((row) => {
        const batch = byId.get(row.batchId)
        return batch ? [toEventDto(row, batch)] : []
      })
      // 先按批次 startedAt,再按批次内 sequence,同 sequence 用事件 id 打破平局;
      // 这些都比 SQLite rowid 顺序可移植。分页已经保证了批次次序,这里再排一次
      // 是为了保持对调用方的顺序契约与分页前一致。
      .sort(
        (a, b) =>
          a.batchStartedAt - b.batchStartedAt ||
          a.sequence - b.sequence ||
          a.id.localeCompare(b.id),
      )

    return { events, nextCursor }
  })

  // GET /api/dramas/:dramaId/history/batches/:batchId/events —— 单批次的完整内容。
  app.get('/api/dramas/:dramaId/history/batches/:batchId/events', async (request, reply) => {
    const { dramaId } = requireTenant(request)
    const { batchId } = request.params as { batchId: string }
    const batch = (
      await db
        .select()
        .from(scriptEditBatch)
        .where(and(eq(scriptEditBatch.id, batchId), eq(scriptEditBatch.dramaId, dramaId)))
    )[0]
    if (!batch) {
      return reply.code(404).send({ error: { code: 'BATCH_NOT_FOUND', message: 'batch not found' } })
    }
    const rows = await db
      .select()
      .from(scriptEditEvent)
      .where(
        and(
          eq(scriptEditEvent.batchId, batchId),
          eq(scriptEditEvent.dramaId, dramaId),
        ),
      )
      .orderBy(asc(scriptEditEvent.sequence))
    return {
      batch: toBatchSummary(batch, rows.length),
      events: rows.map((row) => toEventDto(row, batch)),
    }
  })

  // GET /api/dramas/:dramaId/history/sessions/:sessionId/batches
  // The chat transcript persists messages, but history batches only reference
  // the assistant turn that produced them. Joining through that message gives
  // the session-scoped change cards a durable source after reload / drama
  // switches, without duplicating transcript data into the history tables.
  app.get(
    '/api/dramas/:dramaId/history/sessions/:sessionId/batches',
    async (request, reply) => {
      const { dramaId, userId } = requireTenant(request)
      const { sessionId } = request.params as { sessionId: string }
      const session = (
        await db
          .select({ id: agentSessions.id })
          .from(agentSessions)
          .where(
            and(
              eq(agentSessions.id, sessionId),
              eq(agentSessions.dramaId, dramaId),
              eq(agentSessions.userId, userId),
            ),
          )
          .limit(1)
      )[0]
      if (!session) {
        reply.code(404)
        return { error: { code: 'SESSION_NOT_FOUND', message: 'agent session not found' } }
      }

      const direct = await db
        .select({ batch: scriptEditBatch })
        .from(scriptEditBatch)
        .innerJoin(
          agentMessages,
          eq(scriptEditBatch.agentMessageId, agentMessages.id),
        )
        .where(
          and(
            eq(scriptEditBatch.dramaId, dramaId),
            eq(scriptEditBatch.source, 'agent'),
            eq(agentMessages.sessionId, sessionId),
          ),
        )
        .orderBy(desc(scriptEditBatch.startedAt), desc(scriptEditBatch.id))
        .limit(SESSION_CHANGE_LIMIT)

      const directIds = direct.map((row) => row.batch.id)
      const reverts =
        directIds.length === 0
          ? []
          : await db
              .select()
              .from(scriptEditBatch)
              .where(
                and(
                  eq(scriptEditBatch.dramaId, dramaId),
                  eq(scriptEditBatch.source, 'revert'),
                  inArray(scriptEditBatch.revertOf, directIds),
                ),
              )
              .orderBy(desc(scriptEditBatch.startedAt), desc(scriptEditBatch.id))
              .limit(SESSION_CHANGE_LIMIT)

      const rows = [
        ...new Map(
          [...direct.map((row) => row.batch), ...reverts].map((batch) => [batch.id, batch]),
        ).values(),
      ]
        .sort((a, b) => b.startedAt - a.startedAt || b.id.localeCompare(a.id))
        .slice(0, SESSION_CHANGE_LIMIT)

      const counts = new Map<string, number>()
      if (rows.length > 0) {
        const events = await db
          .select({ batchId: scriptEditEvent.batchId })
          .from(scriptEditEvent)
          .where(
            and(
              inArray(scriptEditEvent.batchId, rows.map((row) => row.id)),
              eq(scriptEditEvent.dramaId, dramaId),
            ),
          )
        for (const event of events) {
          counts.set(event.batchId, (counts.get(event.batchId) ?? 0) + 1)
        }
      }

      return {
        batches: rows.map((row) => toBatchSummary(row, counts.get(row.id) ?? 0)),
      }
    },
  )
}
