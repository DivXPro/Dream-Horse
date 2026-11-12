import { expect, test, vi } from 'vitest'
import { createDramaSession } from '@dreamloom/script-core'
import type { BlockId, BlockLocation, DramaSession, EpisodeId } from '@dreamloom/script-core'
import type { AgentClientConfig } from '../api.js'
import type { HistoryEvent } from './api.js'
import { loadBatchChanges } from './useBatchChanges.js'

function setup() {
  const session = createDramaSession({ dramaId: 'd1', episodes: {} })
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const actionBlockId = session.getEpisodeBlocks(episodeId)[1]!.blockId as BlockId
  return { session, episodeId, actionBlockId }
}

/** The block's location as it stands now — the shape a batch records in `afterJson`. */
function currentLocation(
  session: DramaSession,
  episodeId: EpisodeId,
  blockId: BlockId,
): BlockLocation {
  const blocks = session.getEpisodeBlocks(episodeId)
  const index = blocks.findIndex((node) => node.blockId === blockId)
  if (index === -1) throw new Error(`block ${blockId} is not in episode ${episodeId}`)
  return {
    node: blocks[index]!,
    episodeId,
    sceneId: null,
    afterBlockId: index === 0 ? null : blocks[index - 1]!.blockId,
  }
}

function withText(location: BlockLocation, text: string): BlockLocation {
  return { ...location, node: { ...location.node, text } }
}

function event(input: {
  blockId: string
  kind: HistoryEvent['kind']
  before: BlockLocation | null
  after: BlockLocation | null
  sequence?: number
}): HistoryEvent {
  const anchor = (input.after ?? input.before)!
  return {
    id: `event_${input.blockId}`,
    batchId: 'b1',
    episodeId: anchor.episodeId,
    sceneId: anchor.sceneId,
    blockId: input.blockId,
    kind: input.kind,
    sequence: input.sequence ?? 0,
    beforeJson: input.before ? JSON.stringify(input.before) : null,
    afterJson: input.after ? JSON.stringify(input.after) : null,
    source: 'agent',
    batchStartedAt: 1,
    instruction: '精简',
    agentMessageId: 'm1',
    toolName: 'update_block',
    revertOf: null,
  }
}

function agentFor(events: HistoryEvent[]): AgentClientConfig {
  const fetchFn = vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify({ batch: { id: 'b1', blockCount: events.length }, events }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  )
  return { baseUrl: '/api', dramaId: 'd1', fetchFn }
}

test('maps a batch to the block change sets the diff decorator consumes', async () => {
  const { session, episodeId, actionBlockId } = setup()
  session.setBlockText(actionBlockId, '她轻轻推开窗。')
  const after = currentLocation(session, episodeId, actionBlockId)
  const before = withText(after, '她推开窗。')

  const result = await loadBatchChanges({
    agent: agentFor([event({ blockId: actionBlockId, kind: 'update', before, after })]),
    dramaId: 'd1',
    batchId: 'b1',
    session,
  })

  expect(result).toEqual({
    changes: [
      {
        blockId: actionBlockId,
        kind: 'update',
        beforeText: '她推开窗。',
        afterText: '她轻轻推开窗。',
      },
    ],
    stale: false,
  })
})

test('a missing before/after body reads as empty text instead of throwing', async () => {
  const { session, episodeId, actionBlockId } = setup()
  session.setBlockText(actionBlockId, '新块')
  const after = currentLocation(session, episodeId, actionBlockId)

  const result = await loadBatchChanges({
    agent: agentFor([
      event({ blockId: actionBlockId, kind: 'insert', before: null, after }),
      event({ blockId: 'block_gone', kind: 'delete', before: withText(after, '被删的'), after: null }),
    ]),
    dramaId: 'd1',
    batchId: 'b1',
    session,
  })

  expect(result.changes).toEqual([
    { blockId: actionBlockId, kind: 'insert', beforeText: '', afterText: '新块' },
    { blockId: 'block_gone', kind: 'delete', beforeText: '被删的', afterText: '' },
  ])
  // 删除的块本来就不在文档里:它没有可装饰的锚点,不单独计入 stale;这批里
  // 还有一条画得出来的 insert,所以不算过期。
  expect(result.stale).toBe(false)
})

test('a batch made only of deletes counts as stale: nothing in it can be decorated', async () => {
  const { session, episodeId, actionBlockId } = setup()
  const before = currentLocation(session, episodeId, actionBlockId)
  session.deleteBlockNode(actionBlockId)

  const result = await loadBatchChanges({
    agent: agentFor([event({ blockId: actionBlockId, kind: 'delete', before, after: null })]),
    dramaId: 'd1',
    batchId: 'b1',
    session,
  })

  // 装饰插件无法给缺席的块落笔:不进 stale 的话,用户会看到带零个装饰的只读
  // 编辑器,以为这批什么都没改。
  expect(result.changes).toHaveLength(1)
  expect(result.stale).toBe(true)
})

test('flags staleness when a block no longer holds the text the batch produced', async () => {
  const { session, episodeId, actionBlockId } = setup()
  session.setBlockText(actionBlockId, '批次写入的')
  const after = currentLocation(session, episodeId, actionBlockId)
  const before = withText(after, '原来如此')
  // 用户在批次之后手动改过这一块:装饰插件会静默跳过它。
  session.setBlockText(actionBlockId, '用户后来改的')

  const result = await loadBatchChanges({
    agent: agentFor([event({ blockId: actionBlockId, kind: 'update', before, after })]),
    dramaId: 'd1',
    batchId: 'b1',
    session,
  })

  expect(result.stale).toBe(true)
})

test('flags staleness when the block is gone entirely', async () => {
  const { session, episodeId, actionBlockId } = setup()
  session.setBlockText(actionBlockId, '批次写入的')
  const after = currentLocation(session, episodeId, actionBlockId)
  session.deleteBlockNode(actionBlockId)

  const result = await loadBatchChanges({
    agent: agentFor([event({ blockId: actionBlockId, kind: 'update', before: withText(after, '原来'), after })]),
    dramaId: 'd1',
    batchId: 'b1',
    session,
  })

  expect(result.stale).toBe(true)
})
