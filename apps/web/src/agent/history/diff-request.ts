import { useSyncExternalStore } from 'react'

/**
 * Cross-component hand-off for the change card: the card lives in the global
 * chat panel, the diff mode lives in `ScriptView`, and neither is the other's
 * ancestor. A module-level store is the whole contract — no context plumbing,
 * no new dependency.
 *
 * Requests are commands rather than a single nullable batch id so "hide" can
 * reach the view that currently owns the diff. Each request carries a token:
 * clearing one must never erase a newer request that arrived while a batch was
 * still loading.
 */
export type DiffRequest = {
  token: number
  batchId: string
  action: 'show' | 'hide'
}

let pendingRequest: DiffRequest | null = null
let activeBatchId: string | null = null
let nextToken = 0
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
  pendingRequest = { token: ++nextToken, batchId, action: 'show' }
  emit()
}

/**
 * Ask the script view to close the diff for `batchId`. The active id is cleared
 * immediately so the card switches back to "显示变更" without waiting for the
 * editor effect; the request still reaches `ScriptView` to remove decorations.
 *
 * This is a no-op when another batch is being reviewed: reverting an older card
 * must not close a diff the user opened from a different card.
 */
export function requestHideDiff(batchId: string): void {
  if (activeBatchId !== batchId) return
  pendingRequest = { token: ++nextToken, batchId, action: 'hide' }
  activeBatchId = null
  emit()
}

/**
 * Mark a request as handled. Passing the request identity prevents an old load
 * that finishes late from clearing a newer show/hide command.
 */
export function clearDiffRequest(request?: DiffRequest): void {
  if (request && pendingRequest?.token !== request.token) return
  if (pendingRequest === null) return
  pendingRequest = null
  emit()
}

function getRequestSnapshot(): DiffRequest | null {
  return pendingRequest
}

function getActiveSnapshot(): string | null {
  return activeBatchId
}

/** The next show/hide command awaiting `ScriptView`, or null. */
export function useDiffRequest(): DiffRequest | null {
  return useSyncExternalStore(subscribeDiffRequest, getRequestSnapshot, getRequestSnapshot)
}

/**
 * Record which batch the script editor is actually displaying. `ScriptView`
 * owns this value: it is set only after a batch loads and cleared whenever the
 * editor exits diff mode, including exits initiated inside the editor itself.
 */
export function setActiveDiffBatch(batchId: string | null): void {
  if (activeBatchId === batchId) return
  activeBatchId = batchId
  emit()
}

/** The batch currently rendered as an inline diff in the script editor. */
export function useActiveDiffBatch(): string | null {
  return useSyncExternalStore(subscribeDiffRequest, getActiveSnapshot, getActiveSnapshot)
}
