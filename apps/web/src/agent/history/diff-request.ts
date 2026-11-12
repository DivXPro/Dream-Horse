import { useSyncExternalStore } from 'react'

/**
 * Cross-component hand-off for "在剧本中查看": the change card lives in the
 * global chat panel, the diff mode lives in `ScriptView`, and neither is the
 * other's ancestor. A module-level store is the whole contract — no context
 * plumbing, no new dependency.
 *
 * The request is consumed (see `clearDiffRequest`) rather than merely read, so
 * asking for the same batch twice re-triggers the load instead of silently
 * doing nothing the second time.
 */
let pendingBatchId: string | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function subscribeDiffRequest(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Ask the script view to open batch `batchId` in diff mode. */
export function requestDiff(batchId: string): void {
  pendingBatchId = batchId
  emit()
}

/**
 * Mark the current request as handled: the consumer calls this once the batch is
 * loaded (or failed to load), not before — clearing first would re-run the
 * consumer's effect and drop the load already in flight.
 */
export function clearDiffRequest(): void {
  if (pendingBatchId === null) return
  pendingBatchId = null
  emit()
}

function getSnapshot(): string | null {
  return pendingBatchId
}

/** The batch awaiting review, or null when nothing is pending. */
export function useDiffRequest(): string | null {
  return useSyncExternalStore(subscribeDiffRequest, getSnapshot, getSnapshot)
}
