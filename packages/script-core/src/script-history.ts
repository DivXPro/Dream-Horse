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
