import { beforeEach, describe, expect, test } from 'vitest'
import { createDramaSession } from '@dreamloom/script-core'
import { HistoryRecorder } from './recorder.js'
import type { HistoryBatchPayload } from './api.js'

function fixture() {
  const session = createDramaSession()
  const { episodeId } = session.createEpisodeTree({ title: 'EP1' })
  const actionBlockId = session.getEpisodeBlocks(episodeId)[1]!.blockId
  // Loro 只在 commit 后通知 subscribeLocalUpdates;编辑器与命令层都是经事务
  // 提交的,这里照同样路径写入,让采集由提交通知驱动。
  const edit = (text: string) => {
    session.transaction(() => session.setBlockText(actionBlockId, text), 'setBlockText')
  }
  return { session, edit }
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
