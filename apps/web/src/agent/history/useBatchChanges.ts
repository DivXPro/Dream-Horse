/**
 * Load one history batch as the block change sets the script editor's diff mode
 * consumes, plus the staleness signal the decorator cannot give on its own.
 */
import type { BlockChangeSet } from '@dreamloom/script-react'
import type { BlockId, DramaSession } from '@dreamloom/script-core'
import type { AgentClientConfig } from '../api.js'
import { getBatchEvents } from './api.js'
import { parseLocation } from './reconstruct.js'

export type BatchChanges = {
  changes: BlockChangeSet[]
  /**
   * At least one changed block no longer holds the text this batch produced
   * (the user edited or deleted it afterwards). The decoration plugin skips
   * such blocks silently, so the caller must say so instead of rendering an
   * apparently unchanged batch.
   */
  stale: boolean
}

/**
 * A change is decoratable only when the block is present and still holds
 * `afterText`: every diff offset is computed against that text (`change-diff.ts`
 * bails out when the block text differs).
 *
 * Deletes contribute nothing either way: the deleted block is by definition
 * absent from the live document, so the decorator has no anchor for it. Counting
 * them as stale would flag every batch that deleted a block, drowning the real
 * signal.
 */
function matchesDocument(session: DramaSession, change: BlockChangeSet): boolean {
  if (change.kind === 'delete') return true
  return session.getBlockText(change.blockId as BlockId) === change.afterText
}

/**
 * Read a batch's events and map each one back to its block text pair. Event
 * bodies are full block locations, so a missing or unparseable body reads as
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
    beforeText: parseLocation(event.beforeJson)?.node.text ?? '',
    afterText: parseLocation(event.afterJson)?.node.text ?? '',
  }))
  return {
    changes,
    stale: changes.some((change) => !matchesDocument(opts.session, change)),
  }
}
