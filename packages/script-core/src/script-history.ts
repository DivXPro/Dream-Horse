import type { DramaSession } from './drama.js'
import type { BlockId, EpisodeId, SceneId, ScriptNode } from './schema.js'

/**
 * One block as it stood at one moment. `afterBlockId` is the ordering anchor:
 * the block that preceded it in the same episode (`null` = episode start).
 * Scene membership is duplicated here so a historical rebuild can place a block
 * back into the right scene without re-deriving the scene tree.
 */
export type BlockLocation = {
  node: ScriptNode
  episodeId: EpisodeId
  sceneId: SceneId | null
  afterBlockId: BlockId | null
}

export type BlockIndex = Map<BlockId, BlockLocation>

export type ScriptEditEvent = {
  blockId: BlockId
  kind: 'insert' | 'update' | 'delete'
  /** State before the change; `null` for inserts. */
  before: BlockLocation | null
  /** State after the change; `null` for deletes. */
  after: BlockLocation | null
}

function locationOf(
  node: ScriptNode,
  episodeId: EpisodeId,
  sceneId: SceneId | null,
  afterBlockId: BlockId | null,
): BlockLocation {
  return { node, episodeId, sceneId, afterBlockId }
}

/** Ordered block index for one episode, in document order. */
export function indexEpisodeBlocks(session: DramaSession, episodeId: EpisodeId): BlockIndex {
  const index: BlockIndex = new Map()
  let sceneId: SceneId | null = null
  let previous: BlockId | null = null
  for (const node of session.getEpisodeBlocks(episodeId)) {
    if (node.type === 'sceneHeading') sceneId = node.sceneId
    index.set(node.blockId, locationOf(node, episodeId, sceneId, previous))
    previous = node.blockId
  }
  return index
}

export function indexDramaBlocks(session: DramaSession): Map<EpisodeId, BlockIndex> {
  const byEpisode = new Map<EpisodeId, BlockIndex>()
  for (const episodeId of session.getEpisodeIds()) {
    byEpisode.set(episodeId, indexEpisodeBlocks(session, episodeId))
  }
  return byEpisode
}

function sameLocation(a: BlockLocation, b: BlockLocation): boolean {
  return (
    a.sceneId === b.sceneId &&
    a.afterBlockId === b.afterBlockId &&
    JSON.stringify(a.node) === JSON.stringify(b.node)
  )
}

/**
 * Block-level delta between two indexes. Order follows the `after` index so
 * events read in document order; deletes (absent from `after`) are appended
 * in their pre-change order.
 */
export function diffBlockIndex(before: BlockIndex, after: BlockIndex): ScriptEditEvent[] {
  const events: ScriptEditEvent[] = []
  for (const [blockId, next] of after) {
    const previous = before.get(blockId)
    if (!previous) {
      events.push({ blockId, kind: 'insert', before: null, after: next })
    } else if (!sameLocation(previous, next)) {
      events.push({ blockId, kind: 'update', before: previous, after: next })
    }
  }
  for (const [blockId, previous] of before) {
    if (!after.has(blockId)) {
      events.push({ blockId, kind: 'delete', before: previous, after: null })
    }
  }
  return events
}

/** Flatten an index back into document order. */
export function orderedLocations(index: BlockIndex): BlockLocation[] {
  return [...index.values()].sort((a, b) => {
    if (a.afterBlockId === b.afterBlockId) return 0
    if (a.afterBlockId === b.node.blockId) return 1
    if (b.afterBlockId === a.node.blockId) return -1
    return 0
  })
}

function removeBlock(blocks: BlockLocation[], blockId: BlockId): BlockLocation[] {
  return blocks.filter((block) => block.node.blockId !== blockId)
}

function insertAfter(blocks: BlockLocation[], location: BlockLocation): BlockLocation[] {
  if (location.afterBlockId === null) return [location, ...blocks]
  const at = blocks.findIndex((block) => block.node.blockId === location.afterBlockId)
  if (at === -1) return [...blocks, location]
  return [...blocks.slice(0, at + 1), location, ...blocks.slice(at + 1)]
}

/**
 * Apply one event to an ordered block list.
 *
 * `side: 'after'` replays the change(用于从历史状态推进到当前状态);
 * `side: 'before'` reverses it(用于从当前状态折叠回历史状态)。
 * A `null` target on that side means "the block does not exist then".
 */
export function applyEvent(
  blocks: BlockLocation[],
  event: ScriptEditEvent,
  side: 'before' | 'after',
): BlockLocation[] {
  const target = side === 'after' ? event.after : event.before
  const without = removeBlock(blocks, event.blockId)
  return target === null ? without : insertAfter(without, target)
}

/**
 * Fold a list of events. Callers pass events in chronological order with
 * `side: 'after'` to replay, or in reverse chronological order with
 * `side: 'before'` to reconstruct an earlier state. The input array is never
 * returned as-is nor mutated, so callers can keep using it.
 */
export function foldEvents(
  blocks: BlockLocation[],
  events: ScriptEditEvent[],
  side: 'before' | 'after',
): BlockLocation[] {
  let current = blocks
  for (const event of events) current = applyEvent(current, event, side)
  return current === blocks ? [...blocks] : current
}

/**
 * Reverse a run of events. Deletes are restored FIRST in forward document
 * order — a deleted block's own anchor is either still present or an earlier
 * delete in the same run, so restoring them reversed would hit the
 * append-fallback and silently reorder blocks. Everything else folds
 * newest-first on `'before'`.
 */
export function revertEvents(blocks: BlockLocation[], events: ScriptEditEvent[]): BlockLocation[] {
  const deletes = events.filter((event) => event.kind === 'delete')
  const rest = events.filter((event) => event.kind !== 'delete')
  return foldEvents(foldEvents(blocks, deletes, 'before'), [...rest].reverse(), 'before')
}
