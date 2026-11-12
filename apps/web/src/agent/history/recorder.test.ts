import { beforeEach, describe, expect, test, vi } from 'vitest'
import { bytesToBase64, createDramaSession } from '@dreamloom/script-core'
import type { BlockId } from '@dreamloom/script-core'
import { HistoryRecorder } from './recorder.js'
import type { HistoryBatchPayload } from './api.js'

function fixture() {
  const session = createDramaSession()
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const blocks = session.getEpisodeBlocks(episodeId)
  const heading = blocks[0]!
  if (heading.type !== 'sceneHeading') throw new Error('fixture: episode must open with a scene heading')
  const sceneId = heading.sceneId
  const actionBlockId = blocks[1]!.blockId
  // Loro 只在 commit 后通知 subscribeLocalUpdates;编辑器与命令层都是经事务
  // 提交的,这里照同样路径写入,让采集由提交通知驱动。
  const edit = (text: string) => {
    session.transaction(() => session.setBlockText(actionBlockId, text), 'setBlockText')
  }
  return { session, episodeId, sceneId, actionBlockId, edit }
}

function actionNode(blockId: string, text: string) {
  return { type: 'action' as const, blockId: blockId as BlockId, text }
}

let posts: HistoryBatchPayload[][]

beforeEach(() => {
  posts = []
})

const collected = () => posts.flatMap((batches) => batches)

const flushQueue = async (recorder: HistoryRecorder) => {
  await recorder.flush()
  // flush() 内部 await 了上报,这里再让出一次事件循环,确保副作用已落地。
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('HistoryRecorder', () => {
  test('coalesces repeated edits of the same block into one event', async () => {
    const { session, edit } = fixture()
    const recorder = new HistoryRecorder({
      session,
      post: async (batches) => {
        posts.push(batches)
      },
      now: () => 1000,
    })
    const stop = recorder.start()
    edit('甲')
    edit('甲乙')
    await flushQueue(recorder)
    stop()

    const events = collected().flatMap((batch) => batch.events)
    expect(events).toHaveLength(1)
    expect(events[0]!.kind).toBe('update')
    expect(events[0]!.sequence).toBe(0)
    expect(JSON.parse(events[0]!.beforeJson!).node.text).toBe('')
    expect(JSON.parse(events[0]!.afterJson!).node.text).toBe('甲乙')
  })

  test('tags patches produced inside an agent turn', async () => {
    const { session, edit } = fixture()
    const recorder = new HistoryRecorder({
      session,
      post: async (batches) => {
        posts.push(batches)
      },
      now: () => 2000,
    })
    recorder.start()
    recorder.beginAgentTurn({
      source: 'agent',
      instruction: '精简',
      agentMessageId: 'm1',
      toolName: 'update_block',
    })
    edit('改过')
    await recorder.endAgentTurn()

    const batch = collected()[0]!
    expect(batch).toMatchObject({
      source: 'agent',
      instruction: '精简',
      agentMessageId: 'm1',
      toolName: 'update_block',
    })
  })

  test('falls back to manual outside a turn', async () => {
    const { session, edit } = fixture()
    const recorder = new HistoryRecorder({
      session,
      post: async (batches) => {
        posts.push(batches)
      },
      now: () => 3000,
    })
    recorder.start()
    edit('手动')
    await flushQueue(recorder)
    expect(collected()[0]!.source).toBe('manual')
  })

  test('chains batches by stamping the pre-change version as baseVersion', async () => {
    const { session, edit } = fixture()
    const recorder = new HistoryRecorder({
      session,
      post: async (batches) => {
        posts.push(batches)
      },
      now: () => 5000,
    })
    const initialVersion = bytesToBase64(session.getVersionBytes())
    const stop = recorder.start()
    edit('第一次')
    await flushQueue(recorder)
    edit('第二次')
    await flushQueue(recorder)
    stop()

    const [first, second] = collected()
    expect(first!.baseVersion).toBe(initialVersion)
    expect(first!.version).not.toBe(first!.baseVersion)
    // 消费方按 prev.version === next.baseVersion 串链,缺口链必须能对接上。
    expect(second!.baseVersion).toBe(first!.version)
  })

  test('opens its own tagged batch when a manual batch is still idle', async () => {
    const { session, edit } = fixture()
    const recorder = new HistoryRecorder({
      session,
      post: async (batches) => {
        posts.push(batches)
      },
      now: () => 6000,
    })
    const stop = recorder.start()
    edit('手动')
    recorder.beginAgentTurn({
      source: 'agent',
      instruction: '扩写',
      agentMessageId: 'm2',
      toolName: 'rewrite_scene',
    })
    edit('AI 改写')
    await recorder.endAgentTurn()
    stop()

    const [manual, agent] = collected()
    expect(manual).toMatchObject({
      source: 'manual',
      instruction: null,
      agentMessageId: null,
      toolName: null,
    })
    expect(JSON.parse(manual!.events[0]!.afterJson!).node.text).toBe('手动')
    expect(agent).toMatchObject({
      source: 'agent',
      instruction: '扩写',
      agentMessageId: 'm2',
      toolName: 'rewrite_scene',
    })
    expect(JSON.parse(agent!.events[0]!.afterJson!).node.text).toBe('AI 改写')
  })

  test('never reuses a sequence after an insert is dropped', async () => {
    const { session, episodeId, sceneId, actionBlockId, edit } = fixture()
    const recorder = new HistoryRecorder({
      session,
      post: async (batches) => {
        posts.push(batches)
      },
      now: () => 7000,
    })
    const stop = recorder.start()
    // 三次采集并进同一个批次:插入、删除再插入。插入后被删的块会从批次里消失,
    // 把 "size 即序号" 的槽位腾出来,新块就会与在用块撞号。
    session.transaction(() => {
      session.setBlockText(actionBlockId, '甲')
      session.insertContentBlocks({
        episodeId,
        sceneId,
        afterBlockId: actionBlockId,
        nodes: [actionNode('block_seq_b', '乙')],
      })
      session.insertContentBlocks({
        episodeId,
        sceneId,
        afterBlockId: 'block_seq_b' as BlockId,
        nodes: [actionNode('block_seq_c', '丙')],
      })
    }, 'sequence probe insert')
    session.transaction(() => {
      session.deleteBlockNode('block_seq_b' as BlockId)
    }, 'sequence probe delete')
    session.transaction(() => {
      session.insertContentBlocks({
        episodeId,
        sceneId,
        afterBlockId: 'block_seq_c' as BlockId,
        nodes: [actionNode('block_seq_d', '丁')],
      })
    }, 'sequence probe insert again')
    await flushQueue(recorder)
    stop()

    const sequences = collected().flatMap((batch) => batch.events).map((event) => event.sequence)
    expect(sequences.length).toBeGreaterThan(0)
    expect(new Set(sequences).size).toBe(sequences.length)
  })

  test('stops the retry chain when the unsubscribe runs', async () => {
    vi.useFakeTimers()
    try {
      const { session, edit } = fixture()
      const attempts: HistoryBatchPayload[][] = []
      const recorder = new HistoryRecorder({
        session,
        post: async (batches) => {
          attempts.push(batches)
          throw new Error('offline')
        },
        now: () => 8000,
      })
      const stop = recorder.start()
      edit('第一次')
      await recorder.flush()
      expect(attempts).toHaveLength(1)
      stop()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(attempts).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  test('keeps the payload pending when the transport fails', async () => {
    const { session, edit } = fixture()
    const attempts: HistoryBatchPayload[][] = []
    const recorder = new HistoryRecorder({
      session,
      post: async (batches) => {
        attempts.push(batches)
        throw new Error('offline')
      },
      now: () => 4000,
    })
    const stop = recorder.start()
    edit('第一次')
    await flushQueue(recorder)
    edit('第二次')
    await flushQueue(recorder)
    stop()

    // 每次 flush 都尝试发送(第一次直接发,之后先清重试队列);失败不抛、不丢累积。
    expect(attempts.length).toBeGreaterThanOrEqual(2)
    expect(attempts.every((batches) => batches.length > 0)).toBe(true)
  })
})

describe('HistoryRecorder recent batches', () => {
  test('starts empty and exposes a stable snapshot', () => {
    const { session } = fixture()
    const recorder = new HistoryRecorder({ session, post: async () => {} })
    expect(recorder.getRecentBatches()).toEqual([])
    // useSyncExternalStore 依赖同一份引用:没有新批次时快照身份不变。
    expect(recorder.getRecentBatches()).toBe(recorder.getRecentBatches())
  })

  test('appends flushed batches newest first with their summary fields', async () => {
    const { session, edit } = fixture()
    let clock = 1000
    const recorder = new HistoryRecorder({
      session,
      post: async () => {},
      now: () => clock,
    })
    const stop = recorder.start()
    recorder.beginAgentTurn({ source: 'agent', instruction: '精简', toolName: 'update_block' })
    edit('第一次')
    await recorder.endAgentTurn()
    clock = 2000
    edit('第二次')
    await flushQueue(recorder)
    stop()

    const recent = recorder.getRecentBatches()
    expect(recent).toHaveLength(2)
    expect(recent[0]!.startedAt).toBeGreaterThan(recent[1]!.startedAt)
    expect(recent[0]).toMatchObject({ source: 'manual', instruction: null, blockCount: 1 })
    expect(recent[1]).toMatchObject({
      source: 'agent',
      instruction: '精简',
      toolName: 'update_block',
      blockCount: 1,
      revertOf: null,
    })
    expect(recent[1]!.baseVersion).not.toBe('')
  })

  test('keeps a revert batch marked so its card cannot revert again', async () => {
    const { session, edit } = fixture()
    const recorder = new HistoryRecorder({ session, post: async () => {}, now: () => 3000 })
    recorder.start()
    recorder.beginAgentTurn({ source: 'agent', toolName: 'revert' })
    recorder.setRevertOf('batch_original')
    edit('回退写回')
    await recorder.endAgentTurn()

    expect(recorder.getRecentBatches()[0]).toMatchObject({
      source: 'revert',
      revertOf: 'batch_original',
    })
  })

  test('notifies subscribers and stops after unsubscribe', async () => {
    const { session, edit } = fixture()
    const recorder = new HistoryRecorder({ session, post: async () => {}, now: () => 4000 })
    const listener = vi.fn()
    const unsubscribe = recorder.subscribe(listener)
    recorder.start()
    edit('改动')
    await flushQueue(recorder)
    expect(listener).toHaveBeenCalled()

    unsubscribe()
    listener.mockClear()
    edit('再改')
    await flushQueue(recorder)
    expect(listener).not.toHaveBeenCalled()
    // 退订只断开通知,不影响采集本身。
    expect(recorder.getRecentBatches()).toHaveLength(2)
  })

  test('caps the list at the 20 most recent batches', async () => {
    const { session, edit } = fixture()
    let clock = 10_000
    const recorder = new HistoryRecorder({
      session,
      post: async () => {},
      now: () => clock,
    })
    const stop = recorder.start()
    for (let index = 0; index < 25; index += 1) {
      clock += 1
      edit(`第 ${index} 次`)
      await flushQueue(recorder)
    }
    stop()

    const recent = recorder.getRecentBatches()
    expect(recent).toHaveLength(20)
    // 最新的在最前,被裁掉的是最早的 5 个。
    expect(recent[0]!.startedAt).toBe(10_025)
    expect(recent.at(-1)!.startedAt).toBe(10_006)
  })
})
