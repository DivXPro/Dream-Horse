import type { BlockChangeSet } from '@dreamloom/script-react'
import type { DramaSession, EpisodeId } from '@dreamloom/script-core'

function blocksOf(session: DramaSession, episodeId: EpisodeId): Map<string, string> {
  const blocks = new Map<string, string>()
  for (const block of session.getEpisodeBlocks(episodeId)) {
    blocks.set(block.blockId, block.text)
  }
  return blocks
}

/**
 * Character-level change set between two rebuilt episode versions.
 *
 * The script editor's diff decorations are anchored on the version being
 * displayed, so `after` is the version the history preview renders and
 * `before` supplies the removed runs. Blocks present only in `after` are
 * whole-block inserts; blocks present only in `before` are whole-block deletes
 * (the decorator can only show those when the block still has a DOM anchor,
 * which a historical delete does not).
 */
export function diffVersionSessions(
  before: DramaSession,
  after: DramaSession,
  episodeId: EpisodeId,
): BlockChangeSet[] {
  const beforeBlocks = blocksOf(before, episodeId)
  const afterBlocks = blocksOf(after, episodeId)
  const changes: BlockChangeSet[] = []

  for (const [blockId, afterText] of afterBlocks) {
    const beforeText = beforeBlocks.get(blockId)
    if (beforeText === undefined) {
      changes.push({ blockId, kind: 'insert', beforeText: '', afterText })
    } else if (beforeText !== afterText) {
      changes.push({ blockId, kind: 'update', beforeText, afterText })
    }
  }
  for (const [blockId, beforeText] of beforeBlocks) {
    if (!afterBlocks.has(blockId)) {
      changes.push({ blockId, kind: 'delete', beforeText, afterText: '' })
    }
  }
  return changes
}
