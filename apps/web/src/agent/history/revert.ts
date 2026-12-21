/**
 * Reverting one batch of history by writing the recorded `before` state back
 * into the live document.
 *
 * This is a snapshot-style revert, not a Loro undo: it only touches the blocks
 * the batch names, and it never overwrites a block whose current text no longer
 * matches what the batch produced — a later manual edit always wins and is
 * reported in `skipped` instead.
 */
import { appendBlocks, createMemoryEntityDictionary, deleteBlock } from '@dreamloom/script-core'
import type {
  AppendBlockInput,
  BlockId,
  BlockLocation,
  DramaSession,
  EntityDictionary,
} from '@dreamloom/script-core'
import type { AgentClientConfig } from '../api.js'
import { getBatchEvents } from './api.js'
import type { HistoryEvent } from './api.js'
import type { HistoryRecorder } from './recorder.js'
import { parseBlockLocation } from './reconstruct.js'

export type RevertOutcome = { applied: string[]; skipped: string[] }

/**
 * Map a recorded block node back to an `AppendBlockInput` so a deleted block can
 * be re-created. Returns `null` for blocks the command cannot rebuild without
 * losing content:
 *
 * - `sceneHeading` — recreating a heading creates a scene, which is more than
 *   "undo one change".
 * - `note` — `AppendBlockInput` carries no `visibility`, so an `inline` note
 *   would silently come back as `normal`.
 */
function toAppendInput(blockLocation: BlockLocation): AppendBlockInput | null {
  const node = blockLocation.node
  switch (node.type) {
    case 'action':
    case 'parenthetical':
    case 'dialogue':
      return { type: node.type, text: node.text }
    case 'subtitle':
      // `appendBlocks` 的兜底分支按 `type` + `text` 落库,subtitle 正是这种纯文本
      // 块;`AppendBlockInput` 联合类型只列了主流程的类型,所以这里是一次有意的
      // 断言(不为回退去扩 script-core 的公共命令 API)。
      return { type: 'subtitle', text: node.text } as unknown as AppendBlockInput
    case 'characterCue':
      // 角色提示重建走名字:命令按名字解析/创建角色并链上 `characterId`,
      // 直接写文本会破坏这个结构化引用。
      return { type: 'characterCue', character: node.text }
    case 'transition':
      return node.kind
        ? { type: 'transition', kind: node.kind, text: node.text }
        : { type: 'transition', text: node.text }
    default:
      return null
  }
}

/** `sceneHeading`/`characterCue` 的文本是结构化字段的投影,回退只能整体跳过。 */
function isStructuredText(type: string | undefined): boolean {
  return type === 'sceneHeading' || type === 'characterCue'
}

/** Write `text` back into an existing block. Empty text is a legal revert result. */
function restoreBlockText(session: DramaSession, blockId: BlockId, text: string): void {
  // 走 session 事务而不是 `updateBlockText`:后者拒绝空串,而「改前文本是空」
  // (例如 agent 把空 action 块写成了台词)恰恰是最需要回退的形态之一。
  session.transaction(() => session.setBlockText(blockId, text), 'revertBlockText')
}

/**
 * Undo one event. Returns `false` — the block lands in `skipped` — whenever the
 * document moved on since the batch was recorded.
 */
function revertEvent(
  session: DramaSession,
  dictionary: EntityDictionary,
  event: HistoryEvent,
): boolean {
  const blockId = event.blockId as BlockId

  if (event.kind === 'update') {
    const before = parseBlockLocation(event.beforeJson)
    const after = parseBlockLocation(event.afterJson)
    if (!before || !after) return false
    if (isStructuredText(session.getBlockNodeName(blockId))) return false
    // 冲突规则:只有块现在的内容仍是该批次写下的那份,才允许覆盖。
    if (session.getBlockText(blockId) !== after.node.text) return false
    restoreBlockText(session, blockId, before.node.text)
    return true
  }

  if (event.kind === 'insert') {
    const after = parseBlockLocation(event.afterJson)
    // 记录不出「批次当时写了什么」就无法判断块是否被动过,一律留手。
    if (!after) return false
    const current = session.getBlockText(blockId)
    // 冲突规则同样适用于插入:块还在、内容却已不是该批次写下的那份,说明用户
    // 重写过它,删掉就是静默吞掉用户的文本。
    if (current !== undefined && current !== after.node.text) return false
    // `deleteBlock` 自己拒绝 sceneHeading,所以标题的插入回退也落进 skipped。
    return deleteBlock(session, blockId).ok
  }

  const before = parseBlockLocation(event.beforeJson)
  if (!before || before.sceneId === null) return false
  const rebuild = toAppendInput(before)
  if (!rebuild) return false
  const result = appendBlocks(session, dictionary, {
    sceneId: before.sceneId,
    ...(before.afterBlockId ? { afterBlockId: before.afterBlockId } : {}),
    blocks: [rebuild],
  })
  // 重建会分配新的 blockId:旧 id 不复用,宁可多一个同文本的新块,也不伪造 CRDT id。
  return result.ok
}

/**
 * Write a batch's changes back out of the document and return which blocks were
 * reverted and which were left alone.
 *
 * With `history` present the whole run is recorded as its own `revert` batch
 * (`revertOf` points at the original), so a revert can itself be reverted.
 */
export async function revertBatch(opts: {
  agent: AgentClientConfig
  dramaId: string
  session: DramaSession
  history: HistoryRecorder | null
  batchId: string
  dictionary?: EntityDictionary
  loadEvents?: () => Promise<HistoryEvent[]>
}): Promise<RevertOutcome> {
  const { session, history, batchId } = opts
  const events = opts.loadEvents
    ? await opts.loadEvents()
    : (await getBatchEvents(opts.agent, opts.dramaId, batchId)).events
  const dictionary = opts.dictionary ?? createMemoryEntityDictionary()
  const applied: string[] = []
  const skipped: string[] = []

  try {
    if (history) {
      // Turn 先开、`setRevertOf` 后设:`beginAgentTurn` 会把遗留的待发批次扣下来
      // 立刻发出,而摘批次的路径会清掉 `revertOf`——反过来调用会让本次回退丢掉
      // `source: 'revert'` 标记。
      history.beginAgentTurn({ source: 'agent', toolName: 'revert' })
      history.setRevertOf(batchId)
    }
    for (const event of events) {
      if (revertEvent(session, dictionary, event)) applied.push(event.blockId)
      else skipped.push(event.blockId)
    }
  } finally {
    // 写入可能中途抛错,已改的块也要作为一次 revert 批次落进历史。
    await history?.endAgentTurn()
  }
  return { applied, skipped }
}
