import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FastifyInstance } from 'fastify'
import type { UIMessage } from 'ai'
import { eq } from 'drizzle-orm'
import { buildServer } from '../src/server.js'
import { createLocalObjectStorage } from '../src/storage/local.js'
import { scriptEditBatch, scriptEditEvent } from '../src/db/schema.js'
import { AgentSessionsStore } from '../src/agent/sessions.js'
import { LOCAL_USER_ID } from '../src/identity.js'
import { registerTestDramas } from './fixtures/register-dramas.js'

let app: FastifyInstance
let assetsDir: string

const drama = 'hist'
const otherDrama = 'hist-other'
const deleteDrama = 'hist-del'

function historyUrl(dramaId: string, suffix: string): string {
  return `/api/dramas/${dramaId}/history/${suffix}`
}

function batchPayload(overrides: Record<string, unknown> = {}) {
  return {
    id: 'batch_1',
    episodeId: 'ep1',
    source: 'manual',
    baseVersion: 'v0',
    version: 'v1',
    complete: true,
    startedAt: 1000,
    finishedAt: 2000,
    events: [
      {
        id: 'event_1',
        blockId: 'b1',
        sceneId: 'sc1',
        kind: 'update',
        beforeJson: '{"node":{"type":"action"}}',
        afterJson: '{"node":{"type":"action","text":"hi"}}',
      },
    ],
    ...overrides,
  }
}

async function postBatches(dramaId: string, batches: unknown[]) {
  return app.inject({
    method: 'POST',
    url: historyUrl(dramaId, 'batches'),
    payload: { batches },
  })
}

/**
 * 像 web 客户端那样跟着 `nextCursor` 走完全部页。循环上限只是防实现死循环,
 * 真实页数由被测端点决定。
 */
async function walkHistoryPages(url: string, key: 'batches' | 'events') {
  const pages: Array<Array<Record<string, unknown>>> = []
  const nextCursors: Array<string | null> = []
  let cursor: string | null = null
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const fullUrl = cursor === null ? url : `${url}&cursor=${encodeURIComponent(cursor)}`
    const res = await app.inject({ method: 'GET', url: fullUrl })
    expect(res.statusCode, fullUrl).toBe(200)
    const json = res.json() as Record<string, unknown> & { nextCursor: string | null }
    pages.push(json[key] as Array<Record<string, unknown>>)
    nextCursors.push(json.nextCursor)
    cursor = json.nextCursor
    if (cursor === null) return { pages, nextCursors }
  }
  throw new Error(`paging did not terminate for ${url}`)
}

beforeAll(async () => {
  assetsDir = mkdtempSync(join(tmpdir(), 'script-history-routes-'))
  app = await buildServer({ dbPath: ':memory:', assetStorage: createLocalObjectStorage(assetsDir) })
  await registerTestDramas(app, [drama, otherDrama, deleteDrama])
})

afterAll(async () => {
  await app.close()
  rmSync(assetsDir, { recursive: true, force: true })
})

test('POST /history/batches is idempotent and the queries read it back', async () => {
  const payload = { batches: [batchPayload()] }
  expect((await postBatches(drama, payload.batches)).statusCode).toBe(204)
  expect((await postBatches(drama, payload.batches)).statusCode).toBe(204)

  const batchRows = await app.db
    .select()
    .from(scriptEditBatch)
    .where(eq(scriptEditBatch.id, 'batch_1'))
  expect(batchRows).toHaveLength(1)
  expect(batchRows[0]).toMatchObject({
    dramaId: drama,
    episodeId: 'ep1',
    source: 'manual',
    instruction: null,
    agentMessageId: null,
    toolName: null,
    revertOf: null,
    baseVersion: 'v0',
    version: 'v1',
    complete: true,
    startedAt: 1000,
    finishedAt: 2000,
  })
  const eventRows = await app.db
    .select()
    .from(scriptEditEvent)
    .where(eq(scriptEditEvent.batchId, 'batch_1'))
  expect(eventRows).toHaveLength(1)

  const listed = await app.inject({
    method: 'GET',
    url: historyUrl(drama, 'batches?episodeId=ep1&from=0'),
  })
  expect(listed.statusCode).toBe(200)
  expect(listed.json()).toEqual({
    nextCursor: null,
    batches: [
      {
        id: 'batch_1',
        episodeId: 'ep1',
        source: 'manual',
        instruction: null,
        agentMessageId: null,
        toolName: null,
        revertOf: null,
        baseVersion: 'v0',
        version: 'v1',
        complete: true,
        startedAt: 1000,
        finishedAt: 2000,
        blockCount: 1,
      },
    ],
  })

  const byBatch = await app.inject({
    method: 'GET',
    url: historyUrl(drama, 'batches/batch_1/events'),
  })
  expect(byBatch.statusCode).toBe(200)
  expect(byBatch.json()).toEqual({
    batch: {
      id: 'batch_1',
      episodeId: 'ep1',
      source: 'manual',
      instruction: null,
      agentMessageId: null,
      toolName: null,
      revertOf: null,
      baseVersion: 'v0',
      version: 'v1',
      complete: true,
      startedAt: 1000,
      finishedAt: 2000,
      blockCount: 1,
    },
    events: [
      {
        id: 'event_1',
        batchId: 'batch_1',
        episodeId: 'ep1',
        blockId: 'b1',
        sceneId: 'sc1',
        kind: 'update',
        beforeJson: '{"node":{"type":"action"}}',
        afterJson: '{"node":{"type":"action","text":"hi"}}',
        sequence: 0,
        source: 'manual',
        batchStartedAt: 1000,
        instruction: null,
        agentMessageId: null,
        toolName: null,
        revertOf: null,
      },
    ],
  })

  const forRebuild = await app.inject({
    method: 'GET',
    url: historyUrl(drama, 'events?episodeId=ep1&from=999'),
  })
  expect(forRebuild.statusCode).toBe(200)
  expect(forRebuild.json()).toEqual({
    nextCursor: null,
    events: [
      {
        id: 'event_1',
        batchId: 'batch_1',
        episodeId: 'ep1',
        blockId: 'b1',
        sceneId: 'sc1',
        kind: 'update',
        beforeJson: '{"node":{"type":"action"}}',
        afterJson: '{"node":{"type":"action","text":"hi"}}',
        sequence: 0,
        source: 'manual',
        batchStartedAt: 1000,
        instruction: null,
        agentMessageId: null,
        toolName: null,
        revertOf: null,
      },
    ],
  })
})

test('session change cards restore from durable history and stay session-scoped', async () => {
  const sessions = new AgentSessionsStore(app.db)
  const session = await sessions.create(drama, LOCAL_USER_ID)
  const other = await sessions.create(drama, LOCAL_USER_ID)
  const transcript = (assistantId: string): UIMessage[] => [
    { id: `u_${assistantId}`, role: 'user', parts: [{ type: 'text', text: '把这段改短' }] },
    { id: assistantId, role: 'assistant', parts: [{ type: 'text', text: '改好了' }] },
  ]
  await sessions.putMessages(drama, LOCAL_USER_ID, session.id, transcript('assistant_a1'))
  await sessions.putMessages(drama, LOCAL_USER_ID, other.id, transcript('assistant_a2'))

  const posted = await postBatches(drama, [
    batchPayload({
      id: 'batch_session_change',
      episodeId: 'ep-session',
      source: 'agent',
      agentMessageId: 'assistant_a1',
      startedAt: 10_000,
      finishedAt: 10_100,
      events: [
        { id: 'ev_session_change', blockId: 'b1', sceneId: null, kind: 'update', beforeJson: '{}', afterJson: '{}' },
      ],
    }),
    batchPayload({
      id: 'batch_session_revert',
      episodeId: 'ep-session',
      source: 'revert',
      agentMessageId: null,
      revertOf: 'batch_session_change',
      startedAt: 10_200,
      finishedAt: 10_300,
      events: [
        { id: 'ev_session_revert', blockId: 'b1', sceneId: null, kind: 'update', beforeJson: '{}', afterJson: '{}' },
      ],
    }),
    batchPayload({
      id: 'batch_other_session',
      episodeId: 'ep-session',
      source: 'agent',
      agentMessageId: 'assistant_a2',
      startedAt: 10_400,
      finishedAt: 10_500,
      events: [
        { id: 'ev_other_session', blockId: 'b2', sceneId: null, kind: 'update', beforeJson: '{}', afterJson: '{}' },
      ],
    }),
    batchPayload({
      id: 'batch_manual_session',
      episodeId: 'ep-session',
      source: 'manual',
      startedAt: 10_600,
      finishedAt: 10_700,
      events: [
        { id: 'ev_manual_session', blockId: 'b3', sceneId: null, kind: 'update', beforeJson: '{}', afterJson: '{}' },
      ],
    }),
  ])
  expect(posted.statusCode).toBe(204)

  const restored = await app.inject({
    method: 'GET',
    url: historyUrl(drama, `sessions/${session.id}/batches`),
  })
  expect(restored.statusCode).toBe(200)
  expect(
    (restored.json().batches as Array<{ id: string; blockCount: number }>).map((batch) => [
      batch.id,
      batch.blockCount,
    ]),
  ).toEqual([
    ['batch_session_revert', 1],
    ['batch_session_change', 1],
  ])

  const missing = await app.inject({
    method: 'GET',
    url: historyUrl(drama, 'sessions/session_missing/batches'),
  })
  expect(missing.statusCode).toBe(404)
})

test('events come back ordered by sequence within their batch', async () => {
  const episode = 'ep-seq'
  const posted = await postBatches(drama, [
    batchPayload({
      id: 'batch_seq',
      episodeId: episode,
      startedAt: 7000,
      finishedAt: 7500,
      // 故意先报 sequence 1 再报 0:回读顺序必须由 sequence 决定,而不是插入顺序。
      events: [
        {
          id: 'seq_ev_1',
          blockId: 'b1',
          sceneId: null,
          kind: 'insert',
          beforeJson: null,
          afterJson: '{}',
          sequence: 1,
        },
        {
          id: 'seq_ev_0',
          blockId: 'b2',
          sceneId: null,
          kind: 'insert',
          beforeJson: null,
          afterJson: '{}',
          sequence: 0,
        },
      ],
    }),
  ])
  expect(posted.statusCode).toBe(204)

  const forRebuild = await app.inject({
    method: 'GET',
    url: historyUrl(drama, `events?episodeId=${episode}`),
  })
  expect(forRebuild.json().events.map((event: { id: string; sequence: number }) => [
    event.id,
    event.sequence,
  ])).toEqual([
    ['seq_ev_0', 0],
    ['seq_ev_1', 1],
  ])

  const byBatch = await app.inject({
    method: 'GET',
    url: historyUrl(drama, 'batches/batch_seq/events'),
  })
  expect(
    byBatch.json().events.map((event: { id: string }) => event.id),
  ).toEqual(['seq_ev_0', 'seq_ev_1'])
})

test('events with the same sequence come back ordered by id', async () => {
  const episode = 'ep-tie'
  const posted = await postBatches(drama, [
    batchPayload({
      id: 'batch_tie',
      episodeId: episode,
      startedAt: 8000,
      finishedAt: 8500,
      // 同 sequence 时按事件 id 升序打破平局,与上报顺序无关。
      events: [
        { id: 'tie_zz', blockId: 'b1', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}', sequence: 0 },
        { id: 'tie_aa', blockId: 'b2', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}', sequence: 0 },
      ],
    }),
  ])
  expect(posted.statusCode).toBe(204)

  const forRebuild = await app.inject({
    method: 'GET',
    url: historyUrl(drama, `events?episodeId=${episode}`),
  })
  expect(forRebuild.json().events.map((event: { id: string }) => event.id)).toEqual([
    'tie_aa',
    'tie_zz',
  ])
})

test('event reads stay scoped to the drama, not just the batch id', async () => {
  // 模拟并发双写同一 batch id 后可能遗留的错挂行:batchId 指向本剧目批次,
  // dramaId 却是别的剧目。三个读路径都必须无视它。
  await app.db.insert(scriptEditEvent).values({
    id: 'leak_ev',
    dramaId: otherDrama,
    batchId: 'batch_1',
    episodeId: 'ep1',
    sceneId: null,
    blockId: 'leak',
    kind: 'insert',
    beforeJson: null,
    afterJson: '{}',
  })
  try {
    const forRebuild = await app.inject({
      method: 'GET',
      url: historyUrl(drama, 'events?episodeId=ep1'),
    })
    expect(forRebuild.json().events.map((event: { id: string }) => event.id)).not.toContain('leak_ev')

    const byBatch = await app.inject({
      method: 'GET',
      url: historyUrl(drama, 'batches/batch_1/events'),
    })
    expect(byBatch.json().events.map((event: { id: string }) => event.id)).not.toContain('leak_ev')
    expect(byBatch.json().batch.blockCount).toBe(1)

    const listed = await app.inject({
      method: 'GET',
      url: historyUrl(drama, 'batches?episodeId=ep1'),
    })
    const batchOne = listed
      .json()
      .batches.find((batch: { id: string }) => batch.id === 'batch_1')
    expect(batchOne.blockCount).toBe(1)
  } finally {
    await app.db.delete(scriptEditEvent).where(eq(scriptEditEvent.id, 'leak_ev'))
  }
})

test('re-posting a batch id overwrites its events instead of duplicating them', async () => {
  await postBatches(drama, [
    batchPayload({
      id: 'batch_replace',
      startedAt: 3000,
      finishedAt: 3500,
      events: [
        { id: 'ev_a', blockId: 'b1', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}' },
        { id: 'ev_b', blockId: 'b2', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}' },
      ],
    }),
  ])
  await postBatches(drama, [
    batchPayload({
      id: 'batch_replace',
      startedAt: 3000,
      finishedAt: 3600,
      events: [{ id: 'ev_c', blockId: 'b3', sceneId: null, kind: 'delete', beforeJson: '{}', afterJson: null }],
    }),
  ])

  const rows = await app.db
    .select()
    .from(scriptEditBatch)
    .where(eq(scriptEditBatch.id, 'batch_replace'))
  expect(rows).toHaveLength(1)
  expect(rows[0]?.finishedAt).toBe(3600)

  const events = await app.db
    .select()
    .from(scriptEditEvent)
    .where(eq(scriptEditEvent.batchId, 'batch_replace'))
  expect(events.map((row) => row.id)).toEqual(['ev_c'])

  const listed = await app.inject({
    method: 'GET',
    url: historyUrl(drama, 'batches?episodeId=ep1'),
  })
  const summary = listed.json().batches.find((b: { id: string }) => b.id === 'batch_replace')
  expect(summary.blockCount).toBe(1)
})

test('batch and event queries are ordered and filtered by startedAt range', async () => {
  const roster = 'ep-range'
  await postBatches(drama, [
    batchPayload({
      id: 'range_late',
      episodeId: roster,
      startedAt: 5000,
      finishedAt: 5500,
      instruction: '晚',
      agentMessageId: 'msg_1',
      toolName: 'script_edit',
      revertOf: 'batch_0',
      source: 'agent',
      events: [{ id: 'range_ev_late', blockId: 'b9', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}' }],
    }),
    batchPayload({
      id: 'range_early',
      episodeId: roster,
      startedAt: 1000,
      finishedAt: 1500,
      source: 'quick-action',
      events: [{ id: 'range_ev_early', blockId: 'b8', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}' }],
    }),
  ])

  const all = await app.inject({ method: 'GET', url: historyUrl(drama, `batches?episodeId=${roster}`) })
  expect(all.json().batches.map((b: { id: string }) => b.id)).toEqual(['range_early', 'range_late'])

  const windowed = await app.inject({
    method: 'GET',
    url: historyUrl(drama, `batches?episodeId=${roster}&from=2000&to=6000`),
  })
  expect(windowed.json().batches.map((b: { id: string }) => b.id)).toEqual(['range_late'])

  const events = await app.inject({
    method: 'GET',
    url: historyUrl(drama, `events?episodeId=${roster}&from=2000`),
  })
  expect(events.json().events).toEqual([
    {
      id: 'range_ev_late',
      batchId: 'range_late',
      episodeId: roster,
      blockId: 'b9',
      sceneId: null,
      kind: 'insert',
      beforeJson: null,
      afterJson: '{}',
      sequence: 0,
      source: 'agent',
      batchStartedAt: 5000,
      instruction: '晚',
      agentMessageId: 'msg_1',
      toolName: 'script_edit',
      revertOf: 'batch_0',
    },
  ])

  // Cross-drama scoping: the other drama's histories stay invisible.
  expect(
    (await app.inject({ method: 'GET', url: historyUrl(otherDrama, `batches?episodeId=${roster}`) }))
      .json(),
  ).toEqual({ batches: [], nextCursor: null })
})

test('cursor paging walks batches in startedAt/id order without skipping or repeating an event', async () => {
  const episode = 'ep-page'
  const posted = await postBatches(drama, [
    batchPayload({
      id: 'page_b',
      episodeId: episode,
      startedAt: 1000,
      finishedAt: 1100,
      events: [
        { id: 'page_b_ev_1', blockId: 'b1', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}', sequence: 1 },
        { id: 'page_b_ev_0', blockId: 'b2', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}', sequence: 0 },
      ],
    }),
    batchPayload({
      id: 'page_a',
      episodeId: episode,
      // 与 page_b 同 startedAt:翻页的次序必须由 batch id 打破平局。
      startedAt: 1000,
      finishedAt: 1200,
      events: [
        { id: 'page_a_ev_0', blockId: 'b3', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}' },
      ],
    }),
    batchPayload({
      id: 'page_c',
      episodeId: episode,
      startedAt: 3000,
      finishedAt: 3100,
      events: [
        { id: 'page_c_ev_0', blockId: 'b4', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}' },
      ],
    }),
  ])
  expect(posted.statusCode).toBe(204)

  const batchPages = await walkHistoryPages(
    historyUrl(drama, `batches?episodeId=${episode}&limit=1`),
    'batches',
  )
  expect(batchPages.pages.map((page) => page.map((row) => row['id']))).toEqual([
    ['page_a'],
    ['page_b'],
    ['page_c'],
  ])
  // 非末页都带游标,末页为 null。
  expect(batchPages.nextCursors.slice(0, -1).every((cursor) => typeof cursor === 'string')).toBe(true)
  expect(batchPages.nextCursors.at(-1)).toBeNull()
  // blockCount 按页内批次统计,分页不改变它。
  expect(batchPages.pages.flat().map((row) => row['blockCount'])).toEqual([1, 2, 1])

  const eventPages = await walkHistoryPages(
    historyUrl(drama, `events?episodeId=${episode}&limit=1`),
    'events',
  )
  expect(eventPages.nextCursors.at(-1)).toBeNull()
  const pagedEventIds = eventPages.pages.flat().map((event) => event['id'])
  expect(pagedEventIds).toEqual([
    'page_a_ev_0',
    'page_b_ev_0',
    'page_b_ev_1',
    'page_c_ev_0',
  ])
  // 一页一次 inArray:分页后的拼接结果与不分页读回完全一致(不重不漏)。
  const unpaged = await app.inject({
    method: 'GET',
    url: historyUrl(drama, `events?episodeId=${episode}`),
  })
  expect(unpaged.json().events.map((event: { id: string }) => event.id)).toEqual(pagedEventIds)
})

test('paged history queries reject a malformed limit or cursor', async () => {
  const invalidSuffixes = [
    'batches?episodeId=ep1&limit=abc',
    'batches?episodeId=ep1&limit=1.5',
    'batches?episodeId=ep1&cursor=nope',
    'batches?episodeId=ep1&cursor=%3Abatch_1',
    'batches?episodeId=ep1&cursor=1000%3A',
    'batches?episodeId=ep1&cursor=abc%3Abatch_1',
    'events?episodeId=ep1&limit=abc',
    'events?episodeId=ep1&cursor=nope',
  ]
  for (const suffix of invalidSuffixes) {
    const res = await app.inject({ method: 'GET', url: historyUrl(drama, suffix) })
    expect(res.statusCode, suffix).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
  }

  // 越界的 limit 是夹取（1..500），不是错误。
  const clampedLow = await app.inject({
    method: 'GET',
    url: historyUrl(drama, 'batches?episodeId=ep1&limit=0'),
  })
  expect(clampedLow.statusCode).toBe(200)
  expect(clampedLow.json().batches).toHaveLength(1)
  const clampedHigh = await app.inject({
    method: 'GET',
    url: historyUrl(drama, 'batches?episodeId=ep1&limit=10000'),
  })
  expect(clampedHigh.statusCode).toBe(200)
  expect(clampedHigh.json().nextCursor).toBeNull()
})

test('batch detail returns 404 for unknown or foreign batches', async () => {
  const missing = await app.inject({
    method: 'GET',
    url: historyUrl(drama, 'batches/batch_missing/events'),
  })
  expect(missing.statusCode).toBe(404)
  expect(missing.json()).toEqual({
    error: { code: 'BATCH_NOT_FOUND', message: 'batch not found' },
  })

  expect(
    (
      await postBatches(otherDrama, [
        batchPayload({
          id: 'foreign_batch',
          episodeId: 'ep-other',
          events: [
            { id: 'foreign_ev', blockId: 'b1', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}' },
          ],
        }),
      ])
    ).statusCode,
  ).toBe(204)
  const foreign = await app.inject({
    method: 'GET',
    url: historyUrl(drama, 'batches/foreign_batch/events'),
  })
  expect(foreign.statusCode).toBe(404)

  // A batch id owned by another drama is never overwritten through the upsert.
  const hijack = await postBatches(otherDrama, [batchPayload()])
  expect(hijack.statusCode).toBe(409)
  expect(hijack.json().error.code).toBe('BATCH_NOT_OWNED')
  const owned = await app.db
    .select()
    .from(scriptEditBatch)
    .where(eq(scriptEditBatch.id, 'batch_1'))
  expect(owned[0]?.dramaId).toBe(drama)

  // Event ids are global primary keys: reusing one across dramas is rejected
  // rather than silently rewriting the other drama's event row.
  const eventHijack = await postBatches(otherDrama, [
    batchPayload({
      id: 'foreign_batch_2',
      episodeId: 'ep-other',
      events: [
        { id: 'event_1', blockId: 'b1', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}' },
      ],
    }),
  ])
  expect(eventHijack.statusCode).toBe(409)
  expect(eventHijack.json().error.code).toBe('EVENT_ID_CONFLICT')
  // 冲突必须在任何写入之前判定:被拒的载荷不得留下幽灵批次行
  // (否则它会以 blockCount: 0 出现在 GET /history/batches)。
  expect(
    await app.db.select().from(scriptEditBatch).where(eq(scriptEditBatch.id, 'foreign_batch_2')),
  ).toHaveLength(0)

  // 同一剧目内把同一事件 id 换到另一个批次重报:仍是事件 id 冲突(不是批次归属问题),
  // 同样不得留下被拒载荷的批次行。
  const reusedInNewBatch = await postBatches(drama, [
    batchPayload({
      id: 'batch_reuse_target',
      episodeId: 'ep1',
      events: [
        { id: 'event_1', blockId: 'b1', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}' },
      ],
    }),
  ])
  expect(reusedInNewBatch.statusCode).toBe(409)
  expect(reusedInNewBatch.json().error.code).toBe('EVENT_ID_CONFLICT')
  expect(
    await app.db
      .select()
      .from(scriptEditBatch)
      .where(eq(scriptEditBatch.id, 'batch_reuse_target')),
  ).toHaveLength(0)
})

test('POST /history/batches rejects malformed payloads with 400', async () => {
  const invalidBodies: unknown[] = [
    {},
    { batches: 'nope' },
    { batches: [null] },
    { batches: ['batch'] },
    { batches: [batchPayload({ id: '' })] },
    { batches: [batchPayload({ version: undefined })] },
    { batches: [batchPayload({ source: 'robot' })] },
    { batches: [batchPayload({ startedAt: '1000' })] },
    { batches: [batchPayload({ events: 'nope' })] },
    { batches: [batchPayload({ events: [null] })] },
    { batches: [batchPayload({ events: [{ blockId: 'b1', kind: 'insert' }] })] },
    { batches: [batchPayload({ events: [{ id: 'e', blockId: 'b1', kind: 'replace' }] })] },
    { batches: [batchPayload({ instruction: 42 })] },
    { batches: [batchPayload(), batchPayload()] },
    { batches: [batchPayload({ events: [{ id: 'e_neg', blockId: 'b1', kind: 'insert', sequence: -1 }] })] },
    { batches: [batchPayload({ events: [{ id: 'e_frac', blockId: 'b1', kind: 'insert', sequence: 1.5 }] })] },
    { batches: [batchPayload({ events: [{ id: 'e_str', blockId: 'b1', kind: 'insert', sequence: '0' }] })] },
    // 首个批次完全合法、第二个批次畸形:证明整个载荷校验完才可能写入。
    {
      batches: [
        batchPayload({ id: 'batch_none' }),
        batchPayload({ id: 'batch_broken', startedAt: '1000' }),
      ],
    },
    {
      batches: [
        batchPayload({
          id: 'batch_dup_ev',
          events: [
            { id: 'dup_ev', blockId: 'b1', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}' },
            { id: 'dup_ev', blockId: 'b2', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}' },
          ],
        }),
      ],
    },
  ]
  for (const payload of invalidBodies) {
    const res = await app.inject({
      method: 'POST',
      url: historyUrl(drama, 'batches'),
      payload: payload as never,
    })
    expect(res.statusCode, JSON.stringify(payload)).toBe(400)
    expect(res.json().error.code).toBe('INVALID_BODY')
  }

  // A rejected payload never lands a partial batch.
  expect(
    await app.db.select().from(scriptEditBatch).where(eq(scriptEditBatch.id, 'batch_none')),
  ).toHaveLength(0)
  expect(
    await app.db.select().from(scriptEditEvent).where(eq(scriptEditEvent.batchId, 'batch_none')),
  ).toHaveLength(0)

  // Empty batch list is a valid no-op.
  expect((await postBatches(drama, [])).statusCode).toBe(204)
})

test('history queries validate their query params', async () => {
  expect((await app.inject({ method: 'GET', url: historyUrl(drama, 'batches') })).statusCode).toBe(400)
  expect((await app.inject({ method: 'GET', url: historyUrl(drama, 'events') })).statusCode).toBe(400)
  expect(
    (await app.inject({ method: 'GET', url: historyUrl(drama, 'batches?episodeId=ep1&from=abc') }))
      .statusCode,
  ).toBe(400)
  expect(
    (await app.inject({ method: 'GET', url: historyUrl(drama, 'events?episodeId=ep1&from=abc') }))
      .statusCode,
  ).toBe(400)
})

test('deleting a drama removes its history batches and events', async () => {
  await postBatches(deleteDrama, [
    batchPayload({
      id: 'del_batch',
      episodeId: 'ep-del',
      events: [{ id: 'del_ev', blockId: 'b1', sceneId: null, kind: 'insert', beforeJson: null, afterJson: '{}' }],
    }),
  ])
  expect(
    await app.db.select().from(scriptEditBatch).where(eq(scriptEditBatch.dramaId, deleteDrama)),
  ).toHaveLength(1)
  expect(
    await app.db.select().from(scriptEditEvent).where(eq(scriptEditEvent.dramaId, deleteDrama)),
  ).toHaveLength(1)

  const del = await app.inject({ method: 'DELETE', url: `/api/dramas/${deleteDrama}` })
  expect(del.statusCode).toBe(204)

  expect(
    await app.db.select().from(scriptEditBatch).where(eq(scriptEditBatch.dramaId, deleteDrama)),
  ).toHaveLength(0)
  expect(
    await app.db.select().from(scriptEditEvent).where(eq(scriptEditEvent.dramaId, deleteDrama)),
  ).toHaveLength(0)
  // Other dramas' history is untouched.
  expect(
    await app.db.select().from(scriptEditBatch).where(eq(scriptEditBatch.dramaId, drama)),
  ).not.toHaveLength(0)
})
