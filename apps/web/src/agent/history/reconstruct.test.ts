import { expect, test } from 'vitest'
import {
  createDramaSession,
  diffBlockIndex,
  indexEpisodeBlocks,
  orderedLocations,
} from '@dreamloom/script-core'
import type { BlockId } from '@dreamloom/script-core'
import {
  buildHistoricalEpisode,
  createHistoricalSession,
  isCompleteChain,
  parseBlockLocation,
} from './reconstruct.js'
import type { HistoryBatchSummary, HistoryEvent } from './api.js'

type Index = ReturnType<typeof indexEpisodeBlocks>

function eventsFrom(before: Index, after: Index, batchStartedAt = 100, batchId = 'b1'): HistoryEvent[] {
  return diffBlockIndex(before, after).map((event, index) => ({
    id: `${batchId}_e${index}`, batchId, episodeId: String([...after.values()][0]!.episodeId),
    sceneId: event.after?.sceneId ?? event.before?.sceneId ?? null,
    blockId: event.blockId, kind: event.kind, sequence: index,
    beforeJson: event.before ? JSON.stringify(event.before) : null,
    afterJson: event.after ? JSON.stringify(event.after) : null,
    source: 'manual' as const, batchStartedAt, instruction: null,
    agentMessageId: null, toolName: null, revertOf: null,
  }))
}

/** Heading + `action` + `block_c` + `block_d`, so a delete can chain two blocks. */
function sessionWithFourBlocks() {
  const session = createDramaSession({ dramaId: 'd1', episodes: {} })
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const [heading, action] = session.getEpisodeBlocks(episodeId)
  if (heading!.type !== 'sceneHeading') throw new Error('expected a scene heading')
  session.insertContentBlocks({
    episodeId,
    sceneId: heading!.sceneId,
    afterBlockId: action!.blockId,
    nodes: [
      { type: 'action', blockId: 'block_c' as BlockId, text: '第三块' },
      { type: 'action', blockId: 'block_d' as BlockId, text: '第四块' },
    ],
  })
  return { session, episodeId, actionBlockId: action!.blockId }
}

test('rebuilds the episode state that existed before the events', () => {
  const session = createDramaSession({ dramaId: 'd1', episodes: {} })
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const target = session.getEpisodeBlocks(episodeId)[1]!.blockId
  const before = indexEpisodeBlocks(session, episodeId)
  session.setBlockText(target, '改后')
  const after = indexEpisodeBlocks(session, episodeId)

  const rebuilt = buildHistoricalEpisode(session, episodeId, eventsFrom(before, after))
  expect(rebuilt.complete).toBe(true)
  expect(rebuilt.blocks.map((block) => block.node)).toEqual(orderedLocations(before).map((block) => block.node))
})

test('creates a read-only-capable synthetic session holding the historical blocks', () => {
  const session = createDramaSession({ dramaId: 'd1', episodes: {} })
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const target = session.getEpisodeBlocks(episodeId)[1]!.blockId
  const before = indexEpisodeBlocks(session, episodeId)
  session.setBlockText(target, '改后')
  const after = indexEpisodeBlocks(session, episodeId)

  const historical = createHistoricalSession(session, episodeId, eventsFrom(before, after), 'd1')
  expect(historical.getEpisodeBlocks(episodeId))
    .toEqual(orderedLocations(before).map((block) => block.node))
  expect(historical.getEpisodeBlocks(episodeId).map((node) => node.blockId))
    .toEqual([...before.keys()])
  expect(historical.getEpisodeTitle(episodeId)).toBe('EP1')
})

test('orders events by batch start time before folding, whatever order they arrived in', () => {
  const session = createDramaSession({ dramaId: 'd1', episodes: {} })
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const target = session.getEpisodeBlocks(episodeId)[1]!.blockId
  const original = indexEpisodeBlocks(session, episodeId)
  session.setBlockText(target, '第一次改')
  const firstEdit = indexEpisodeBlocks(session, episodeId)
  session.setBlockText(target, '第二次改')
  const secondEdit = indexEpisodeBlocks(session, episodeId)

  const newerFirst = [
    ...eventsFrom(firstEdit, secondEdit, 200, 'b2'),
    ...eventsFrom(original, firstEdit, 100, 'b1'),
  ]
  const rebuilt = buildHistoricalEpisode(session, episodeId, newerFirst)
  expect(rebuilt.blocks.map((block) => block.node))
    .toEqual(orderedLocations(original).map((block) => block.node))
})

test('restores blocks deleted in separate batches to their original order', () => {
  const { session, episodeId, actionBlockId } = sessionWithFourBlocks()
  const original = indexEpisodeBlocks(session, episodeId)
  expect([...original.keys()].slice(1)).toEqual([actionBlockId, 'block_c', 'block_d'])
  session.deleteBlockNode(actionBlockId)
  const afterFirstDelete = indexEpisodeBlocks(session, episodeId)
  session.deleteBlockNode('block_c' as BlockId)
  const afterSecondDelete = indexEpisodeBlocks(session, episodeId)
  expect([...afterSecondDelete.keys()]).toEqual([[...original.keys()][0], 'block_d'])

  const rebuilt = buildHistoricalEpisode(session, episodeId, [
    ...eventsFrom(original, afterFirstDelete, 100, 'b1'),
    ...eventsFrom(afterFirstDelete, afterSecondDelete, 200, 'b2'),
  ])
  expect(rebuilt.blocks.map((block) => block.node))
    .toEqual(orderedLocations(original).map((block) => block.node))
})

test('ignores events recorded for another episode', () => {
  const session = createDramaSession({ dramaId: 'd1', episodes: {} })
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const target = session.getEpisodeBlocks(episodeId)[1]!.blockId
  const before = indexEpisodeBlocks(session, episodeId)
  session.setBlockText(target, '改后')
  const after = indexEpisodeBlocks(session, episodeId)
  const foreign = eventsFrom(before, after).map((event) => ({ ...event, episodeId: 'episode_other' }))

  const rebuilt = buildHistoricalEpisode(session, episodeId, foreign)
  expect(rebuilt.blocks.map((block) => block.node))
    .toEqual(orderedLocations(after).map((block) => block.node))
})

test('rejects JSON that is not a block set', () => {
  expect(parseBlockLocation(null)).toBeNull()
  expect(parseBlockLocation('{')).toBeNull()
  expect(parseBlockLocation('{"node":{}}')).toBeNull()
  expect(parseBlockLocation('[]')).toBeNull()
  expect(parseBlockLocation('{"node":{"blockId":"block_a"},"episodeId":"e1","sceneId":null,"afterBlockId":null}'))
    .toEqual({ node: { blockId: 'block_a' }, episodeId: 'e1', sceneId: null, afterBlockId: null })
})

test('reports an incomplete range when any batch failed to report', () => {
  const batch = { complete: true } as HistoryBatchSummary
  expect(isCompleteChain([])).toBe(true)
  expect(isCompleteChain([batch])).toBe(true)
  expect(isCompleteChain([batch, { complete: false } as HistoryBatchSummary])).toBe(false)
})
