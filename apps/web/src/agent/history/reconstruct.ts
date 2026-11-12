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

/** Decode the `beforeJson`/`afterJson` column; a truncated or absent body means "not there". */
export function parseLocation(json: string | null): BlockLocation | null {
  if (!json) return null
  try {
    return JSON.parse(json) as BlockLocation
  } catch {
    return null
  }
}

function toEditEvent(event: HistoryEvent): ScriptEditEvent | null {
  const before = parseLocation(event.beforeJson)
  const after = parseLocation(event.afterJson)
  if (!before && !after) return null
  return { blockId: event.blockId, kind: event.kind, before, after }
}

/**
 * Rebuild the block list of `episodeId` as it stood before `events`.
 * `events` may arrive in any order; they are sorted by batch start time and
 * folded newest-first on the `before` side.
 */
export function buildHistoricalEpisode(
  session: DramaSession,
  episodeId: EpisodeId,
  events: HistoryEvent[],
): { blocks: BlockLocation[]; complete: boolean } {
  const editEvents = [...events]
    .sort((a, b) => a.batchStartedAt - b.batchStartedAt || a.sequence - b.sequence)
    .map(toEditEvent)
    .filter((event): event is ScriptEditEvent => event !== null)
  const current = orderedLocations(indexEpisodeBlocks(session, episodeId))
  // 块级事件本身不携带「批次是否上报成功」的信息,缺口由 `isCompleteChain`
  // 判定;这里的重建只要事件读得出就完整。
  return { blocks: revertEvents(current, editEvents), complete: true }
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
  })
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
