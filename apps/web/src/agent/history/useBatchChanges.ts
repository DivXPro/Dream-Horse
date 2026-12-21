/**
 * Load one history batch as the block change sets the script editor's diff mode
 * consumes, plus the staleness signal the decorator cannot give on its own.
 */
import type { BlockChangeSet } from '@dreamloom/script-react'
import type { BlockId, DramaSession } from '@dreamloom/script-core'
import type { AgentClientConfig } from '../api.js'
import { getBatchEvents } from './api.js'
import { parseBlockLocation } from './reconstruct.js'

export type BatchChanges = {
  changes: BlockChangeSet[]
  /**
   * The batch cannot be shown as a faithful diff: at least one changed block no
   * longer holds the text this batch produced, or nothing in the batch is
   * decoratable at all. The decoration plugin skips such blocks silently, so the
   * caller must say so instead of rendering an apparently unchanged batch.
   */
  stale: boolean
}

/**
 * A change is decoratable only when the block is present and still holds
 * `afterText`: every diff offset is computed against that text (`change-diff.ts`
 * bails out when the block text differs). Deletes never reach here — the deleted
 * block is by definition absent from the live document, so the decorator has no
 * anchor for it (see `stale` below).
 */
function matchesDocument(session: DramaSession, change: BlockChangeSet): boolean {
  return session.getBlockText(change.blockId as BlockId) === change.afterText
}

/**
 * Read a batch's events and map each one back to its block text pair. Event
 * bodies are full block sets, so a missing or unparseable body reads as
 * empty text rather than throwing — a batch recorded in a broken shape still
 * shows what it can.
 */
export async function loadBatchChanges(opts: {
  agent: AgentClientConfig
  dramaId: string
  batchId: string
  session: DramaSession
}): Promise<BatchChanges> {
  const { events } = await getBatchEvents(opts.agent, opts.dramaId, opts.batchId)
  const changes: BlockChangeSet[] = events.map((event) => ({
    blockId: event.blockId,
    kind: event.kind,
    beforeText: parseBlockLocation(event.beforeJson)?.node.text ?? '',
    afterText: parseBlockLocation(event.afterJson)?.node.text ?? '',
  }))
  // 删除永远装饰不出来(被删的块不在活文档里,没有锚点),所以只有非删除的
  // 变更能决定「这批到底画不画得出来」。删除不计入 stale,否则删过任何块的批次
  // 都会报过期,把真正的信号淹掉;但全是删除的批次一件都画不出来,必须报过期,
  // 不然用户只会看到带零个装饰的只读编辑器,以为这批没改动。
  const decoratable = changes.filter((change) => change.kind !== 'delete')
  const stale =
    decoratable.some((change) => !matchesDocument(opts.session, change)) ||
    (changes.length > 0 && decoratable.length === 0)
  return { changes, stale }
}
