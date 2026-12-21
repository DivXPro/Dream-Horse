import { bytesToBase64, diffBlockIndex, indexDramaBlocks } from '@dreamloom/script-core'
import type { BlockIndex, DramaSession, EpisodeId, ScriptEditEvent } from '@dreamloom/script-core'
import type {
  HistoryBatchPayload,
  HistoryBatchSummary,
  HistoryEventPayload,
  HistorySource,
} from './api.js'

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
  /** Next `sequence` to hand out; monotonic so a dropped event never frees its slot. */
  nextSequence: number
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
/** How many finished batches the agent feed keeps for its change cards. */
const RECENT_BATCH_LIMIT = 20

/** Batch read shape (`blockCount`, no event bodies) for the change cards. */
function toSummary(batch: HistoryBatchPayload): HistoryBatchSummary {
  return {
    id: batch.id,
    episodeId: batch.episodeId,
    source: batch.source,
    instruction: batch.instruction ?? null,
    agentMessageId: batch.agentMessageId ?? null,
    toolName: batch.toolName ?? null,
    revertOf: batch.revertOf ?? null,
    baseVersion: batch.baseVersion,
    version: batch.version,
    complete: batch.complete,
    startedAt: batch.startedAt,
    finishedAt: batch.finishedAt,
    blockCount: batch.events.length,
  }
}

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
 * from the batch. `sequence` comes from the batch's monotonic counter on the
 * block's first appearance and is kept across merges.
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
  /** Batches this recorder finished, newest first — the agent feed's change cards. */
  private recentBatches: HistoryBatchSummary[] = []
  private readonly listeners = new Set<() => void>()
  /**
   * Version of the last recorded state — i.e. the version *before* the next
   * change. Consumers chain batches by `prev.version === next.baseVersion`, so
   * a batch must be stamped with this, never with the post-write version.
   */
  private previousVersion = ''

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

  /**
   * Notify whenever a batch is finished. The change cards live off this list:
   * no chat message part carries a batch. The recorder is the live source;
   * ChatPanel hydrates the durable, session-scoped copy from the server when it
   * opens a conversation.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Finished batches, newest first, capped at `RECENT_BATCH_LIMIT`. The same
   * array identity is returned until the next batch lands, so it can back
   * `useSyncExternalStore` directly. Read-only: mutating it in place would
   * corrupt the snapshot React compares against.
   */
  getRecentBatches(): readonly HistoryBatchSummary[] {
    return this.recentBatches
  }

  /** Remember the batches a flush just produced and wake the change cards. */
  private recordRecent(batches: HistoryBatchPayload[]): void {
    if (batches.length === 0) return
    // Stable sort: batches finished in the same millisecond keep the
    // newest-flush-first order the spread establishes.
    this.recentBatches = [...batches.map(toSummary), ...this.recentBatches]
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, RECENT_BATCH_LIMIT)
    for (const listener of this.listeners) listener()
  }

  /** Subscribe to local writes. Returns the unsubscribe function. */
  start(): () => void {
    this.refreshBaseline()
    const unsubscribe = this.session.subscribeLocalUpdates(() => this.capture())
    return () => {
      unsubscribe()
      this.clearRetryTimer()
    }
  }

  refreshBaseline(): void {
    this.indexes = indexDramaBlocks(this.session)
    this.previousVersion = bytesToBase64(this.session.getVersionBytes())
  }

  beginAgentTurn(info: AgentTurnInfo): void {
    // A batch left pending by pre-turn writes must not absorb the turn's changes
    // (it would keep the earlier `manual` tag) and its idle timer must not fire
    // mid-turn: detach and post it now, so the turn opens its own tagged batch.
    this.clearIdleTimer()
    const batches = this.takePendingBatches()
    if (batches.length > 0) void this.sendBatches(batches)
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
      const batch = this.ensureBatch(episodeId, at)
      for (const event of events) {
        const existing = batch.events.get(event.blockId)
        const merged = mergeEvent(
          existing,
          event,
          `event_${event.blockId}_${at}_${this.counter++}`,
          existing?.sequence ?? batch.nextSequence++,
        )
        if (merged === null) batch.events.delete(event.blockId)
        else batch.events.set(event.blockId, merged)
      }
    }
    this.indexes = next
    this.previousVersion = version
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

  private ensureBatch(episodeId: EpisodeId, at: number): PendingBatch {
    const existing = this.pending.get(episodeId)
    if (existing) return existing
    const batch: PendingBatch = {
      episodeId,
      startedAt: at,
      baseVersion: this.previousVersion,
      events: new Map(),
      nextSequence: 0,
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
    if (this.turn) return
    this.clearIdleTimer()
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      // A turn may have started after this timer was armed.
      if (this.turn) return
      void this.flush()
    }, this.idleMs)
  }

  private clearIdleTimer(): void {
    if (this.idleTimer === null) return
    clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  private clearRetryTimer(): void {
    if (this.retryTimer === null) return
    clearTimeout(this.retryTimer)
    this.retryTimer = null
  }

  async flush(): Promise<void> {
    this.clearIdleTimer()
    if (this.retryQueue.length > 0) await this.drainRetryQueue()
    const batches = this.takePendingBatches()
    if (batches.length === 0) return
    await this.sendBatches(batches)
  }

  /** Post batches, queueing them for retry (never throwing) when the transport fails. */
  private async sendBatches(batches: HistoryBatchPayload[]): Promise<void> {
    try {
      await this.post(batches)
      this.retryAttempt = 0
    } catch {
      this.enqueueRetry(batches)
    }
  }

  /** Detach every non-empty pending batch, stamped with the current version. */
  private takePendingBatches(): HistoryBatchPayload[] {
    // `revertOf` marks at most one batch — the batch created next. Clearing it at
    // the top (before the early return) keeps a turn that writes nothing from
    // leaking the marker onto whatever the user edits afterwards; batches already
    // created hold their own copy.
    this.revertOf = null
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
    this.recordRecent(batches)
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
    this.clearRetryTimer()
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
