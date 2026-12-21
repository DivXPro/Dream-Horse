import { describe, expect, it } from 'vitest'
import { createDramaSession } from './drama.js'
import {
  applyEvent,
  diffBlockIndex,
  foldEvents,
  indexEpisodeBlocks,
  orderedLocations,
  revertEvents,
} from './script-history.js'
import type { BlockLocation, ScriptEditEvent } from './script-history.js'
import type { BlockId, EpisodeId, SceneId } from './schema.js'

function sessionWithBlocks() {
  const session = createDramaSession()
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const blocks = session.getEpisodeBlocks(episodeId)
  return { session, episodeId, actionBlockId: blocks[1]!.blockId }
}

/**
 * Six blocks in one scene: the initial heading + action (A), then B, C, D, E,
 * so a delete can target a block with survivors both before and after it.
 */
function sessionWithFiveBlocks() {
  const session = createDramaSession()
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const [heading, opening] = session.getEpisodeBlocks(episodeId)
  const sceneId = (heading as { sceneId: SceneId }).sceneId
  session.insertContentBlocks({
    episodeId,
    sceneId,
    afterBlockId: opening!.blockId,
    nodes: [
      { type: 'action', blockId: 'block_b' as BlockId, text: 'B' },
      { type: 'action', blockId: 'block_c' as BlockId, text: 'C' },
      { type: 'action', blockId: 'block_d' as BlockId, text: 'D' },
      { type: 'action', blockId: 'block_e' as BlockId, text: 'E' },
    ],
  })
  return { session, episodeId, sceneId, openingBlockId: opening!.blockId }
}

function ids(blocks: BlockLocation[]): BlockId[] {
  return blocks.map((block) => block.node.blockId)
}

describe('indexEpisodeBlocks', () => {
  it('records scene membership and the preceding block id', () => {
    const { session, episodeId } = sessionWithBlocks()
    const index = indexEpisodeBlocks(session, episodeId as EpisodeId)
    const heading = [...index.values()][0]!
    const action = [...index.values()][1]!
    expect(heading.node.type).toBe('sceneHeading')
    expect(heading.sceneId).toBe((heading.node as { sceneId: SceneId }).sceneId)
    expect(heading.afterBlockId).toBeNull()
    expect(action.afterBlockId).toBe(heading.node.blockId)
    expect(action.sceneId).toBe(heading.sceneId)
  })
})

describe('diffBlockIndex', () => {
  it('reports an update when only text changed', () => {
    const { session, episodeId, actionBlockId } = sessionWithBlocks()
    const before = indexEpisodeBlocks(session, episodeId as EpisodeId)
    session.setBlockText(actionBlockId as BlockId, '她推开窗。')
    const after = indexEpisodeBlocks(session, episodeId as EpisodeId)
    const events = diffBlockIndex(before, after)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      blockId: actionBlockId,
      kind: 'update',
      after: { node: { text: '她推开窗。' } },
    })
    expect(events[0]!.before).toMatchObject({ node: { text: '' } })
  })

  it('reports insert and delete with positions', () => {
    const { session, episodeId, actionBlockId } = sessionWithBlocks()
    const before = indexEpisodeBlocks(session, episodeId as EpisodeId)
    session.insertContentBlocks({
      episodeId,
      sceneId: [...before.values()][0]!.sceneId as SceneId,
      afterBlockId: actionBlockId as BlockId,
      nodes: [{ type: 'action', blockId: 'block_inserted' as BlockId, text: '雨声渐密。' }],
    })
    const after = indexEpisodeBlocks(session, episodeId as EpisodeId)
    const events = diffBlockIndex(before, after)
    expect(events.map((e) => e.kind)).toEqual(['insert'])
    expect(events[0]!.after!.afterBlockId).toBe(actionBlockId)
  })

  it('emits nothing for identical indexes', () => {
    const { session, episodeId } = sessionWithBlocks()
    const index = indexEpisodeBlocks(session, episodeId as EpisodeId)
    expect(diffBlockIndex(index, index)).toEqual([])
  })
})

describe('foldEvents', () => {
  it('replays events forward onto the recorded before-state', () => {
    const { session, episodeId, actionBlockId } = sessionWithBlocks()
    const base = orderedLocations(indexEpisodeBlocks(session, episodeId as EpisodeId))
    session.setBlockText(actionBlockId as BlockId, '她推开窗。')
    const next = indexEpisodeBlocks(session, episodeId as EpisodeId)
    const events = diffBlockIndex(new Map(base.map((l) => [l.node.blockId, l])), next)
    const replayed = foldEvents(base, events, 'after')
    expect(orderedLocations(next).map((l) => l.node)).toEqual(replayed.map((l) => l.node))
  })

  it('reverts merged changes back to the pre-change state', () => {
    const { session, episodeId, actionBlockId } = sessionWithBlocks()
    const base = orderedLocations(indexEpisodeBlocks(session, episodeId as EpisodeId))
    session.setBlockText(actionBlockId as BlockId, '第一次改。')
    session.setBlockText(actionBlockId as BlockId, '第二次改。')
    const next = indexEpisodeBlocks(session, episodeId as EpisodeId)
    const events = diffBlockIndex(new Map(base.map((l) => [l.node.blockId, l])), next)
    // 合并后每块只有一条 update:before = 首次改动前,after = 最后状态
    expect(events).toHaveLength(1)
    expect(revertEvents(orderedLocations(next), events).map((l) => l.node)).toEqual(base.map((l) => l.node))
  })

  it('re-inserts a deleted block at its recorded position', () => {
    const { session, episodeId, actionBlockId } = sessionWithBlocks()
    const base = orderedLocations(indexEpisodeBlocks(session, episodeId as EpisodeId))
    session.deleteBlockNode(actionBlockId as BlockId)
    const next = indexEpisodeBlocks(session, episodeId as EpisodeId)
    const events = diffBlockIndex(new Map(base.map((l) => [l.node.blockId, l])), next)
    expect(events[0]!.kind).toBe('delete')
    expect(revertEvents(orderedLocations(next), events).map((l) => l.node.blockId))
      .toEqual(base.map((l) => l.node.blockId))
  })

  it('is a no-op when the event list is empty', () => {
    const { session, episodeId } = sessionWithBlocks()
    const base = orderedLocations(indexEpisodeBlocks(session, episodeId as EpisodeId))
    const folded = foldEvents(base, [], 'after')
    expect(folded).toEqual(base)
    expect(folded).not.toBe(base)
  })

  it('replays an insert at its recorded position', () => {
    const { session, episodeId, sceneId, openingBlockId } = sessionWithFiveBlocks()
    const base = orderedLocations(indexEpisodeBlocks(session, episodeId as EpisodeId))
    session.insertContentBlocks({
      episodeId,
      sceneId,
      afterBlockId: openingBlockId as BlockId,
      nodes: [{ type: 'action', blockId: 'block_inserted' as BlockId, text: '雨声渐密。' }],
    })
    const next = indexEpisodeBlocks(session, episodeId as EpisodeId)
    const events = diffBlockIndex(new Map(base.map((l) => [l.node.blockId, l])), next)
    expect(events.map((e) => e.kind)).toEqual(['insert', 'update'])
    const replayed = ids(foldEvents(base, events, 'after'))
    expect(replayed).toEqual(ids(orderedLocations(next)))
    expect(replayed[2]).toBe('block_inserted')
  })

  it('drops the block when an insert is reverted', () => {
    const { session, episodeId, sceneId, openingBlockId } = sessionWithFiveBlocks()
    const base = orderedLocations(indexEpisodeBlocks(session, episodeId as EpisodeId))
    session.insertContentBlocks({
      episodeId,
      sceneId,
      afterBlockId: openingBlockId as BlockId,
      nodes: [{ type: 'action', blockId: 'block_inserted' as BlockId, text: '雨声渐密。' }],
    })
    const next = indexEpisodeBlocks(session, episodeId as EpisodeId)
    const events = diffBlockIndex(new Map(base.map((l) => [l.node.blockId, l])), next)
    expect(ids(revertEvents(orderedLocations(next), events))).toEqual(ids(base))
  })

  it('re-inserts a mid-document delete at its recorded position', () => {
    const { session, episodeId } = sessionWithFiveBlocks()
    const base = orderedLocations(indexEpisodeBlocks(session, episodeId as EpisodeId))
    session.deleteBlockNode('block_c' as BlockId)
    const next = indexEpisodeBlocks(session, episodeId as EpisodeId)
    const events = diffBlockIndex(new Map(base.map((l) => [l.node.blockId, l])), next)
    expect(events.filter((e) => e.kind === 'delete')).toHaveLength(1)
    const reverted = ids(revertEvents(orderedLocations(next), events))
    expect(reverted).toEqual(ids(base))
    expect(reverted[3]).toBe('block_c')
  })

  it('restores consecutive deletes in document order', () => {
    const { session, episodeId } = sessionWithFiveBlocks()
    const base = orderedLocations(indexEpisodeBlocks(session, episodeId as EpisodeId))
    session.deleteBlockNode('block_b' as BlockId)
    session.deleteBlockNode('block_c' as BlockId)
    const next = indexEpisodeBlocks(session, episodeId as EpisodeId)
    const events = diffBlockIndex(new Map(base.map((l) => [l.node.blockId, l])), next)
    expect(events.map((e) => e.kind)).toEqual(['update', 'delete', 'delete'])
    expect(ids(orderedLocations(next))).toEqual([base[0]!.node.blockId, base[1]!.node.blockId, 'block_d', 'block_e'])
    expect(ids(revertEvents(orderedLocations(next), events))).toEqual(ids(base))
  })

  it('applies one event on either side, reading a null target as absence', () => {
    const { session, episodeId } = sessionWithFiveBlocks()
    const base = orderedLocations(indexEpisodeBlocks(session, episodeId as EpisodeId))
    const removed = base[2]!
    const deleteEvent: ScriptEditEvent = {
      blockId: removed.node.blockId,
      kind: 'delete',
      before: removed,
      after: null,
    }
    const afterSide = applyEvent(base, deleteEvent, 'after')
    expect(ids(afterSide)).toEqual(ids(base).filter((id) => id !== removed.node.blockId))
    expect(ids(applyEvent(afterSide, deleteEvent, 'before'))).toEqual(ids(base))
  })
})
