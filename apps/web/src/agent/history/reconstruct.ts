import {
  createDramaSession,
  indexEpisodeBlocks,
  orderedLocations,
  revertEvents,
} from '@dreamloom/script-core'
import type {
  BlockLocation,
  DramaSession,
  EpisodeId,
  ScriptEditEvent,
  ScriptNode,
} from '@dreamloom/script-core'
import type { HistoryBatchSummary, HistoryEvent } from './api.js'

/** Decode the `beforeJson`/`afterJson` column; a truncated or wrong-shaped body means "not there". */
export function parseBlockLocation(json: string | null): BlockLocation | null {
  if (!json) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return null
  }
  // 只靠 `JSON.parse` 会把任意合法 JSON 当成块位置,后面渲染时才炸;锚点字段
  // 是后续 `afterBlockId` 排序和插入的唯一依据,缺失即视为无法使用。
  const node = (parsed as { node?: { blockId?: unknown } } | null)?.node
  if (typeof node?.blockId !== 'string') return null
  return parsed as BlockLocation
}

function toEditEvent(event: HistoryEvent): ScriptEditEvent | null {
  const before = parseBlockLocation(event.beforeJson)
  const after = parseBlockLocation(event.afterJson)
  if (!before && !after) return null
  return { blockId: event.blockId, kind: event.kind, before, after }
}

type BatchEvents = { batchId: string; startedAt: number; events: HistoryEvent[] }

/** Group events by batch, batches oldest first, events in ascending `sequence`. */
function groupByBatch(events: HistoryEvent[]): BatchEvents[] {
  const byBatch = new Map<string, BatchEvents>()
  for (const event of events) {
    const batch = byBatch.get(event.batchId)
    if (batch) batch.events.push(event)
    else byBatch.set(event.batchId, {
      batchId: event.batchId,
      startedAt: event.batchStartedAt,
      events: [event],
    })
  }
  return [...byBatch.values()]
    .map((batch) => ({ ...batch, events: batch.events.sort((a, b) => a.sequence - b.sequence) }))
    // 批次开始时间理论上唯一;同毫秒时按 id 兜底,保证折叠顺序可复现。
    .sort((a, b) => a.startedAt - b.startedAt || a.batchId.localeCompare(b.batchId))
}

/**
 * Rebuild the block list of `episodeId` as it stood before `events`.
 *
 * `events` may arrive in any order; they are grouped by batch and folded one
 * batch at a time, newest batch first. `revertEvents` restores a batch's deletes
 * next to the anchor recorded at delete time, and that anchor is only reliable
 * inside the batch that recorded it: two blocks deleted in different batches walk
 * the same anchor, so folding everything in one call shuffles them.
 */
export function buildHistoricalEpisode(
  session: DramaSession,
  episodeId: EpisodeId,
  events: HistoryEvent[],
): { blocks: BlockLocation[]; complete: boolean } {
  const batches = groupByBatch(events.filter((event) => event.episodeId === episodeId))
  let blocks = orderedLocations(indexEpisodeBlocks(session, episodeId))
  for (const batch of batches.reverse()) {
    const editEvents = batch.events
      .map(toEditEvent)
      .filter((event): event is ScriptEditEvent => event !== null)
    blocks = revertEvents(blocks, editEvents)
  }
  // 块级事件本身不携带「批次是否上报成功」的信息,缺口由 `isCompleteChain`
  // 判定;这里的重建只要事件读得出就完整。
  return { blocks, complete: true }
}

/** Wrap the rebuilt block list in a throwaway session for read-only rendering. */
export function createHistoricalSession(
  session: DramaSession,
  episodeId: EpisodeId,
  events: HistoryEvent[],
  dramaId: string,
): DramaSession {
  const { blocks } = buildHistoricalEpisode(session, episodeId, events)
  const nodes: ScriptNode[] = blocks.map((block) => block.node)
  return createDramaSession({
    dramaId,
    episodes: {
      [episodeId]: { episodeId, title: session.getEpisodeTitle(episodeId) ?? '', blocks: nodes },
    },
  }, session.primaryLanguage)
}

/**
 * True when every batch in the range was reported successfully.
 *
 * 只依据上报结果(`complete`),**不比较 version 链**:Loro 的 version 会被
 * 不产生块变化的本写入推高(改集名、写镜头/实体数据),按
 * `prev.version === next.baseVersion` 判缺口会把正常历史误报为「记录不完整」。
 * `baseVersion`/`version` 仅作排查线索保留。
 */
export function isCompleteChain(batches: HistoryBatchSummary[]): boolean {
  return batches.every((batch) => batch.complete)
}
