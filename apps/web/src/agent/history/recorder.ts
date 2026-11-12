import { bytesToBase64, diffBlockIndex, indexDramaBlocks } from '@dreamloom/script-core'
import type { BlockIndex, DramaSession, EpisodeId, ScriptEditEvent } from '@dreamloom/script-core'
import type { HistoryBatchPayload, HistoryEventPayload, HistorySource } from './api.js'

export type AgentTurnInfo = {
  source: 'agent' | 'quick-action'
  instruction?: string
  agentMessageId?: string
  toolName?: string
}

type PendingBatch = {
  episodeId: EpisodeId
  startedAt: number
  baseVersion: string
  events: Map<string, HistoryEventPayload>
  source: HistorySource
  instruction: string | null
  agentMessageId: string | null
  toolName: string | null
  revertOf: string | null
  complete: boolean
}

/** Exponential backoff for the retry queue: 500ms → 1s → 2s → 4s (capped). */
const RETRY_DELAYS_MS = [500, 1000, 2000, 4000]
const RETRY_QUEUE_LIMIT = 500

/**
 * Fold a repeated change to the same block into one event: keep the earliest
 * `before`, the latest `after`, and derive the net kind.
 *
 * | existing | incoming | result |
 * | --- | --- | --- |
 * | insert | update | insert |
 * | insert | delete | 丢弃(块从未存在过) |
 * | update | update | update |
 * | update | delete | delete |
 * | delete | insert | update(删了又建回同一个 id) |
 *
 * Returns `null` when the two changes cancel out and the block must be removed
 * from the batch. The first appearance order within the batch (`sequence`) is
 * kept across merges.
 */
function mergeEvent(
  existing: HistoryEventPayload | undefined,
  event: ScriptEditEvent,
  id: string,
  sequence: number,
): HistoryEventPayload | null {
  const next: HistoryEventPayload = {
    id: existing?.id ?? id,
    blockId: event.blockId,
    sceneId: event.after?.sceneId ?? event.before?.sceneId ?? null,
    kind: event.kind,
    beforeJson: event.before ? JSON.stringify(event.before) : null,
    afterJson: event.after ? JSON.stringify(event.after) : null,
    sequence: existing?.sequence ?? sequence,
  }
  if (!existing) return next
  next.beforeJson = existing.beforeJson
  if (existing.kind === 'insert') {
    if (event.kind === 'delete') return null
    next.kind = 'insert'
    return next
  }
  if (event.kind === 'delete') {
    next.kind = 'delete'
    next.afterJson = null
    return next
  }
  next.kind = 'update'
  return next
}

/**
 * Change capture for the script history feed.
 *
 * Every local write (typing, drag, paste, AI command, undo/redo) goes through
 * `session.subscribeLocalUpdates`, so the recorder re-indexes the drama after
 * each notification and diffs it against the previous index per episode.
 * Changes coalesce into one event per block per batch and are posted when the
 * batch goes idle, grows too old, or grows too large — never mid-agent-turn.
 */
export class HistoryRecorder {
  private readonly session: DramaSession
  private readonly post: (batches: HistoryBatchPayload[]) => Promise<void>
  private readonly now: () => number
  private readonly idleMs: number
  private readonly maxAgeMs: number
  private readonly maxEvents: number
  private readonly pending = new Map<EpisodeId, PendingBatch>()
  private retryQueue: HistoryBatchPayload[] = []
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private retryAttempt = 0
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private turn: AgentTurnInfo | null = null
  private revertOf: string | null = null
  private counter = 0
  private indexes: Map<EpisodeId, BlockIndex> | null = null

  constructor(opts: {
    session: DramaSession
    post: (batches: HistoryBatchPayload[]) => Promise<void>
    now?: () => number
    idleMs?: number
    maxAgeMs?: number
    maxEvents?: number
  }) {
    this.session = opts.session
    this.post = opts.post
    this.now = opts.now ?? Date.now
    this.idleMs = opts.idleMs ?? 2000
    this.maxAgeMs = opts.maxAgeMs ?? 5000
    this.maxEvents = opts.maxEvents ?? 50
  }

  /** Subscribe to local writes. Returns the unsubscribe function. */
  start(): () => void {
    this.indexes = indexDramaBlocks(this.session)
    return this.session.subscribeLocalUpdates(() => this.capture())
  }

  beginAgentTurn(info: AgentTurnInfo): void {
    this.turn = info
  }

  async endAgentTurn(): Promise<void> {
    this.turn = null
    await this.flush()
  }

  setRevertOf(batchId: string): void {
    this.revertOf = batchId
  }

  private capture(): void {
    if (!this.indexes) return
    const next = indexDramaBlocks(this.session)
    const version = bytesToBase64(this.session.getVersionBytes())
    const at = this.now()
    for (const [episodeId, nextIndex] of next) {
      const previous = this.indexes.get(episodeId) ?? new Map()
      const events = diffBlockIndex(previous, nextIndex)
      if (events.length === 0) continue
      const batch = this.ensureBatch(episodeId, at, version)
      for (const event of events) {
        const merged = mergeEvent(
          batch.events.get(event.blockId),
          event,
          `event_${event.blockId}_${at}_${this.counter++}`,
          batch.events.size,
        )
        if (merged === null) batch.events.delete(event.blockId)
        else batch.events.set(event.blockId, merged)
      }
    }
    this.indexes = next
    // A turn owns its batch: it is only posted by endAgentTurn().
    if (this.turn) return
    const expired = [...this.pending.values()].some(
      (batch) => batch.events.size >= this.maxEvents || at - batch.startedAt >= this.maxAgeMs,
    )
    if (expired) {
      void this.flush()
      return
    }
    this.scheduleIdleFlush()
  }

  private ensureBatch(episodeId: EpisodeId, at: number, version: string): PendingBatch {
    const existing = this.pending.get(episodeId)
    if (existing) return existing
    const batch: PendingBatch = {
      episodeId,
      startedAt: at,
      baseVersion: version,
      events: new Map(),
      source: this.revertOf ? 'revert' : (this.turn?.source ?? 'manual'),
      instruction: this.turn?.instruction ?? null,
      agentMessageId: this.turn?.agentMessageId ?? null,
      toolName: this.turn?.toolName ?? null,
      revertOf: this.revertOf,
      complete: this.retryQueue.length === 0,
    }
    this.pending.set(episodeId, batch)
    return batch
  }

  private scheduleIdleFlush(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      void this.flush()
    }, this.idleMs)
  }

  async flush(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
    if (this.retryQueue.length > 0) await this.drainRetryQueue()
    const batches = this.takePendingBatches()
    if (batches.length === 0) return
    try {
      await this.post(batches)
      this.retryAttempt = 0
    } catch {
      this.enqueueRetry(batches)
    }
  }

  /** Detach every non-empty pending batch, stamped with the current version. */
  private takePendingBatches(): HistoryBatchPayload[] {
    if (this.pending.size === 0) return []
    const version = bytesToBase64(this.session.getVersionBytes())
    const finishedAt = this.now()
    const batches: HistoryBatchPayload[] = []
    for (const [episodeId, batch] of this.pending) {
      this.pending.delete(episodeId)
      if (batch.events.size === 0) continue
      batches.push({
        id: `batch_${episodeId}_${batch.startedAt}_${this.counter++}`,
        episodeId,
        source: batch.source,
        instruction: batch.instruction,
        agentMessageId: batch.agentMessageId,
        toolName: batch.toolName,
        revertOf: batch.revertOf,
        baseVersion: batch.baseVersion,
        version,
        complete: batch.complete,
        startedAt: batch.startedAt,
        finishedAt,
        events: [...batch.events.values()],
      })
    }
    this.revertOf = null
    return batches
  }

  private enqueueRetry(batches: HistoryBatchPayload[]): void {
    this.retryQueue.push(...batches)
    while (this.retryQueue.length > RETRY_QUEUE_LIMIT) this.retryQueue.shift()
    this.scheduleRetry()
  }

  private scheduleRetry(): void {
    if (this.retryTimer !== null || this.retryQueue.length === 0) return
    const delay = RETRY_DELAYS_MS[Math.min(this.retryAttempt, RETRY_DELAYS_MS.length - 1)]!
    this.retryAttempt += 1
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      void this.drainRetryQueue()
    }, delay)
  }

  private async drainRetryQueue(): Promise<void> {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
    const queued = this.retryQueue
    this.retryQueue = []
    try {
      await this.post(queued)
      this.retryAttempt = 0
    } catch {
      this.retryQueue = [...queued, ...this.retryQueue]
      this.scheduleRetry()
    }
  }
}
