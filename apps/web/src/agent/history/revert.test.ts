import { expect, test } from 'vitest'
import {
  appendBlocks,
  createDramaSession,
  createMemoryEntityDictionary,
  deleteBlock,
} from '@dreamloom/script-core'
import type {
  BlockId,
  BlockLocation,
  DramaSession,
  EntityDictionary,
  EpisodeId,
} from '@dreamloom/script-core'
import { revertBatch } from './revert.js'
import type { HistoryEvent } from './api.js'
import { HistoryRecorder } from './recorder.js'
import type { HistoryBatchPayload } from './api.js'

function setup() {
  const session = createDramaSession({ dramaId: 'd1', episodes: {} })
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const actionBlockId = session.getEpisodeBlocks(episodeId)[1]!.blockId as BlockId
  session.setBlockText(actionBlockId, '改后文本')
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
  let sceneId: BlockLocation['sceneId'] = null
  for (let i = index; i >= 0; i -= 1) {
    const node = blocks[i]!
    if (node.type === 'sceneHeading') {
      sceneId = node.sceneId
      break
    }
  }
  return {
    node: blocks[index]!,
    episodeId,
    sceneId,
    afterBlockId: index === 0 ? null : blocks[index - 1]!.blockId,
  }
}

function withText(location: BlockLocation, text: string): BlockLocation {
  return { ...location, node: { ...location.node, text } }
}

function event(input: {
  blockId: BlockId
  kind: HistoryEvent['kind']
  before: BlockLocation | null
  after: BlockLocation | null
}): HistoryEvent {
  const anchor = (input.after ?? input.before)!
  return {
    id: `event_${input.blockId}`,
    batchId: 'b1',
    episodeId: anchor.episodeId,
    sceneId: anchor.sceneId,
    blockId: input.blockId,
    kind: input.kind,
    sequence: 0,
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

test('restores the before-text when the block is unchanged since', async () => {
  const { session, episodeId, actionBlockId } = setup()
  const after = currentLocation(session, episodeId, actionBlockId)
  const before = withText(after, '原文本')
  const outcome = await revertBatch({
    agent: {} as never,
    dramaId: 'd1',
    session,
    history: null,
    batchId: 'b1',
    loadEvents: async () => [event({ blockId: actionBlockId, kind: 'update', before, after })],
  })
  expect(outcome.applied).toEqual([actionBlockId])
  expect(session.getBlockText(actionBlockId)).toBe('原文本')
})

test('skips blocks edited after the batch', async () => {
  const { session, episodeId, actionBlockId } = setup()
  const after = currentLocation(session, episodeId, actionBlockId)
  const before = withText(after, '原文本')
  session.setBlockText(actionBlockId, '用户又改了')
  const outcome = await revertBatch({
    agent: {} as never,
    dramaId: 'd1',
    session,
    history: null,
    batchId: 'b1',
    loadEvents: async () => [event({ blockId: actionBlockId, kind: 'update', before, after })],
  })
  expect(outcome.applied).toEqual([])
  expect(outcome.skipped).toEqual([actionBlockId])
  expect(session.getBlockText(actionBlockId)).toBe('用户又改了')
})

test('restores an empty before-text', async () => {
  const { session, episodeId, actionBlockId } = setup()
  const after = currentLocation(session, episodeId, actionBlockId)
  const before = withText(after, '')
  const outcome = await revertBatch({
    agent: {} as never,
    dramaId: 'd1',
    session,
    history: null,
    batchId: 'b1',
    loadEvents: async () => [event({ blockId: actionBlockId, kind: 'update', before, after })],
  })
  expect(outcome.applied).toEqual([actionBlockId])
  expect(session.getBlockText(actionBlockId)).toBe('')
})

test('skips a scene heading, whose text is a structured field', async () => {
  const { session, episodeId } = setup()
  const headingId = session.getEpisodeBlocks(episodeId)[0]!.blockId as BlockId
  const after = currentLocation(session, episodeId, headingId)
  const before = withText(after, '内景 客厅 - 日')
  const outcome = await revertBatch({
    agent: {} as never,
    dramaId: 'd1',
    session,
    history: null,
    batchId: 'b1',
    loadEvents: async () => [event({ blockId: headingId, kind: 'update', before, after })],
  })
  expect(outcome.applied).toEqual([])
  expect(outcome.skipped).toEqual([headingId])
  expect(session.getBlockText(headingId)).toBe(after.node.text)
})

test('deletes the block an insert added', async () => {
  const { session, episodeId, actionBlockId } = setup()
  const after = currentLocation(session, episodeId, actionBlockId)
  const outcome = await revertBatch({
    agent: {} as never,
    dramaId: 'd1',
    session,
    history: null,
    batchId: 'b1',
    loadEvents: async () => [
      event({ blockId: actionBlockId, kind: 'insert', before: null, after }),
    ],
  })
  expect(outcome.applied).toEqual([actionBlockId])
  expect(session.getBlockNodeName(actionBlockId)).toBeUndefined()
})

test('skips an inserted block the user retyped since', async () => {
  const { session, episodeId, actionBlockId } = setup()
  const after = currentLocation(session, episodeId, actionBlockId)
  session.setBlockText(actionBlockId, '用户重写的台词')
  const outcome = await revertBatch({
    agent: {} as never,
    dramaId: 'd1',
    session,
    history: null,
    batchId: 'b1',
    loadEvents: async () => [
      event({ blockId: actionBlockId, kind: 'insert', before: null, after }),
    ],
  })
  // 插入回退要删块,但块里的内容已经不是该批次写下的那份:留着,报 skipped。
  expect(outcome.applied).toEqual([])
  expect(outcome.skipped).toEqual([actionBlockId])
  expect(session.getBlockNodeName(actionBlockId)).toBe('action')
  expect(session.getBlockText(actionBlockId)).toBe('用户重写的台词')
})

test('re-creates a deleted block after its recorded anchor', async () => {
  const { session, episodeId, actionBlockId } = setup()
  const before = currentLocation(session, episodeId, actionBlockId)
  expect(deleteBlock(session, actionBlockId).ok).toBe(true)
  const outcome = await revertBatch({
    agent: {} as never,
    dramaId: 'd1',
    session,
    history: null,
    batchId: 'b1',
    loadEvents: async () => [
      event({ blockId: actionBlockId, kind: 'delete', before, after: null }),
    ],
  })
  expect(outcome.applied).toEqual([actionBlockId])
  // 新块拿到新 id,但内容和位置都回到删除前:heading 之后的第一块。
  const blocks = session.getEpisodeBlocks(episodeId)
  expect(blocks).toHaveLength(2)
  expect(blocks[1]!.blockId).not.toBe(actionBlockId)
  expect(blocks[1]!.text).toBe('改后文本')
})

test('skips re-creating a deleted block whose recorded text was empty', async () => {
  const { session, episodeId, actionBlockId } = setup()
  // 批次要重建的是一个空文本块,而 `appendBlocks` 拒绝空文本(默认分支
  // `block.text.trim()` 为空即 INVALID_INPUT),所以这条删除只能留在 skipped。
  const before = withText(currentLocation(session, episodeId, actionBlockId), '')
  expect(deleteBlock(session, actionBlockId).ok).toBe(true)
  const outcome = await revertBatch({
    agent: {} as never,
    dramaId: 'd1',
    session,
    history: null,
    batchId: 'b1',
    loadEvents: async () => [
      event({ blockId: actionBlockId, kind: 'delete', before, after: null }),
    ],
  })
  expect(outcome.applied).toEqual([])
  expect(outcome.skipped).toEqual([actionBlockId])
  expect(session.getEpisodeBlocks(episodeId)).toHaveLength(1)
})

test('records the revert as its own batch and always closes the turn', async () => {
  const { session, episodeId, actionBlockId } = setup()
  const after = currentLocation(session, episodeId, actionBlockId)
  const before = withText(after, '原文本')
  const calls: string[] = []
  const history = {
    beginAgentTurn: (info: { source: string; toolName?: string }) => {
      calls.push(`begin:${info.source}/${info.toolName}`)
    },
    setRevertOf: (id: string) => {
      calls.push(`revertOf:${id}`)
    },
    endAgentTurn: async () => {
      calls.push('end')
    },
  } as unknown as HistoryRecorder

  await revertBatch({
    agent: {} as never,
    dramaId: 'd1',
    session,
    history,
    batchId: 'b1',
    loadEvents: async () => [event({ blockId: actionBlockId, kind: 'update', before, after })],
  })
  expect(calls).toEqual(['begin:agent/revert', 'revertOf:b1', 'end'])

  // 第二次回退:第一条块写回成功,重建删除的角色提示时实体库炸掉——批次仍要收尾。
  calls.length = 0
  session.setBlockText(actionBlockId, '改后文本')
  const action = currentLocation(session, episodeId, actionBlockId)
  const dictionary = createMemoryEntityDictionary()
  appendBlocks(session, dictionary, {
    sceneId: action.sceneId!,
    afterBlockId: actionBlockId,
    blocks: [{ type: 'characterCue', character: '阿明' }],
  })
  const cueId = session.getEpisodeBlocks(episodeId)[2]!.blockId as BlockId
  const cue = currentLocation(session, episodeId, cueId)
  expect(deleteBlock(session, cueId).ok).toBe(true)
  const failingDictionary = {
    getCharacters: (): never => {
      throw new Error('dictionary down')
    },
  } as unknown as EntityDictionary
  await expect(
    revertBatch({
      agent: {} as never,
      dramaId: 'd1',
      session,
      history,
      batchId: 'b1',
      dictionary: failingDictionary,
      loadEvents: async () => [
        event({ blockId: actionBlockId, kind: 'update', before, after }),
        event({ blockId: cueId, kind: 'delete', before: cue, after: null }),
      ],
    }),
  ).rejects.toThrow('dictionary down')
  // 第一块已经写回了,失败也不能把它捂在没上报的批次里。
  expect(session.getBlockText(actionBlockId)).toBe('原文本')
  expect(calls).toEqual(['begin:agent/revert', 'revertOf:b1', 'end'])
})

test('lands the revert in history as its own tagged batch', async () => {
  const session = createDramaSession({ dramaId: 'd1', episodes: {} })
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const blocks = session.getEpisodeBlocks(episodeId)
  const heading = blocks[0]!
  if (heading.type !== 'sceneHeading') {
    throw new Error('fixture: episode must open with a scene heading')
  }
  const actionBlockId = blocks[1]!.blockId as BlockId
  const extraBlockId = 'block_extra' as BlockId
  session.insertContentBlocks({
    episodeId,
    sceneId: heading.sceneId,
    afterBlockId: actionBlockId,
    nodes: [{ type: 'action', blockId: extraBlockId, text: '第二块' }],
  })

  const posts: HistoryBatchPayload[] = []
  const recorder = new HistoryRecorder({
    session,
    post: async (batches) => {
      posts.push(...batches)
    },
    now: () => 1000,
  })
  const stop = recorder.start()

  recorder.beginAgentTurn({ source: 'agent', toolName: 'update_block' })
  session.transaction(() => session.setBlockText(actionBlockId, '改后文本'), 'setBlockText')
  await recorder.endAgentTurn()
  const original = posts[0]!
  const originalEvents: HistoryEvent[] = original.events.map((payload) => ({
    ...payload,
    batchId: original.id,
    episodeId,
    source: 'agent',
    batchStartedAt: original.startedAt,
    instruction: null,
    agentMessageId: null,
    toolName: 'update_block',
    revertOf: null,
  }))

  // 回退前还留着一笔没上报的手动批次:它必须原样上报成 manual,不能把
  // revertOf 标记带过来,也不能吞掉本次回退的 source。
  session.transaction(() => session.setBlockText(extraBlockId, '第二块改了'), 'setBlockText')

  const outcome = await revertBatch({
    agent: {} as never,
    dramaId: 'd1',
    session,
    history: recorder,
    batchId: original.id,
    dictionary: createMemoryEntityDictionary(),
    loadEvents: async () => originalEvents,
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  stop()

  expect(outcome).toEqual({ applied: [actionBlockId], skipped: [] })
  expect(session.getBlockText(actionBlockId)).toBe('')
  expect(session.getBlockText(extraBlockId)).toBe('第二块改了')

  const revert = posts.find((batch) => batch.revertOf === original.id)
  expect(revert?.source).toBe('revert')
  expect(revert?.toolName).toBe('revert')
  expect(revert?.events.map((payload) => payload.blockId)).toEqual([actionBlockId])
  // 这条 revert 事件的 before 就是 agent 那次写入的 after,所以它还能被再回退。
  expect(JSON.parse(revert!.events[0]!.beforeJson!).node.text).toBe('改后文本')
  const manual = posts.find((batch) =>
    batch.events.some((payload) => payload.blockId === extraBlockId),
  )
  expect(manual?.source).toBe('manual')
  expect(manual?.revertOf).toBeNull()
})

test('a revert that applies nothing does not tag the next manual edit', async () => {
  const session = createDramaSession({ dramaId: 'd1', episodes: {} })
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const blocks = session.getEpisodeBlocks(episodeId)
  const heading = blocks[0]!
  if (heading.type !== 'sceneHeading') {
    throw new Error('fixture: episode must open with a scene heading')
  }
  const actionBlockId = blocks[1]!.blockId as BlockId
  const extraBlockId = 'block_extra' as BlockId
  session.insertContentBlocks({
    episodeId,
    sceneId: heading.sceneId,
    afterBlockId: actionBlockId,
    nodes: [{ type: 'action', blockId: extraBlockId, text: '第二块' }],
  })

  const posts: HistoryBatchPayload[] = []
  const recorder = new HistoryRecorder({
    session,
    post: async (batches) => {
      posts.push(...batches)
    },
    now: () => 1000,
  })
  const stop = recorder.start()

  recorder.beginAgentTurn({ source: 'agent', toolName: 'update_block' })
  session.transaction(() => session.setBlockText(actionBlockId, '改后文本'), 'setBlockText')
  await recorder.endAgentTurn()
  const original = posts[0]!
  const originalEvents: HistoryEvent[] = original.events.map((payload) => ({
    ...payload,
    batchId: original.id,
    episodeId,
    source: 'agent',
    batchStartedAt: original.startedAt,
    instruction: null,
    agentMessageId: null,
    toolName: 'update_block',
    revertOf: null,
  }))

  // 用户在回退前改了这块:回退整批跳过,一笔都写不进文档。
  session.transaction(() => session.setBlockText(actionBlockId, '用户又改了'), 'setBlockText')

  const outcome = await revertBatch({
    agent: {} as never,
    dramaId: 'd1',
    session,
    history: recorder,
    batchId: original.id,
    loadEvents: async () => originalEvents,
  })
  expect(outcome).toEqual({ applied: [], skipped: [actionBlockId] })

  // 一笔都没写进去的回退不能把 `revertOf` 留在记录器上:用户接下来的手动改动
  // 必须是 manual,而不是「回退 b1」的下半场。
  session.transaction(() => session.setBlockText(extraBlockId, '第二块改了'), 'setBlockText')
  await recorder.flush()
  stop()

  const manual = posts.find((batch) =>
    batch.events.some((payload) => payload.blockId === extraBlockId),
  )
  expect(manual?.source).toBe('manual')
  expect(manual?.revertOf).toBeNull()
  expect(posts.some((batch) => batch.source === 'revert')).toBe(false)
})
