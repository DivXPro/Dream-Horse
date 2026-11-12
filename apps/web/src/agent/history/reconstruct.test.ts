import { expect, test } from 'vitest'
import { createDramaSession, diffBlockIndex, indexEpisodeBlocks, orderedLocations } from '@dreamloom/script-core'
import { buildHistoricalEpisode, createHistoricalSession, isCompleteChain } from './reconstruct.js'
import type { HistoryBatchSummary, HistoryEvent } from './api.js'

function eventsFrom(
  before: ReturnType<typeof indexEpisodeBlocks>,
  after: ReturnType<typeof indexEpisodeBlocks>,
  batchStartedAt = 100,
): HistoryEvent[] {
  return diffBlockIndex(before, after).map((event, index) => ({
    id: `e${index}`, batchId: 'b1', episodeId: String([...after.values()][0]!.episodeId),
    sceneId: event.after?.sceneId ?? event.before?.sceneId ?? null,
    blockId: event.blockId, kind: event.kind, sequence: index,
    beforeJson: event.before ? JSON.stringify(event.before) : null,
    afterJson: event.after ? JSON.stringify(event.after) : null,
    source: 'manual' as const, batchStartedAt, instruction: null,
    agentMessageId: null, toolName: null, revertOf: null,
  }))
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
  expect(historical.getEpisodeBlocks(episodeId).map((node) => node.text))
    .toEqual(orderedLocations(before).map((block) => block.node.text))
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
    ...eventsFrom(firstEdit, secondEdit, 200),
    ...eventsFrom(original, firstEdit, 100),
  ]
  const rebuilt = buildHistoricalEpisode(session, episodeId, newerFirst)
  expect(rebuilt.blocks.map((block) => block.node))
    .toEqual(orderedLocations(original).map((block) => block.node))
})

test('reports an incomplete range when any batch failed to report', () => {
  const batch = { complete: true } as HistoryBatchSummary
  expect(isCompleteChain([])).toBe(true)
  expect(isCompleteChain([batch])).toBe(true)
  expect(isCompleteChain([batch, { complete: false } as HistoryBatchSummary])).toBe(false)
})
