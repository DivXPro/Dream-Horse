import { useSyncExternalStore } from 'react'

/**
 * Cross-component hand-off for a selection card's "在剧本中选中": the card lives
 * in the global chat panel, the editor lives in `ScriptView`, and neither is the
 * other's ancestor. A module-level store is the whole contract — same pattern as
 * the history diff request.
 *
 * Unlike a plain read, the request is cleared by its consumer: clicking a card
 * for another episode has to survive the navigation the click itself triggers,
 * so `ScriptView` drops it once the range is selected (or is given up on).
 */
export type SelectionRequestTarget = {
  episodeId: string
  anchors: { blockId: string; from: number; to: number }[]
}

let pending: SelectionRequestTarget | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function subscribeSelectionRequest(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Ask the script view to select these anchors of `episodeId` in the live editor. */
export function requestSelectionRange(target: SelectionRequestTarget): void {
  pending = target
  emit()
}

/** Mark the pending request as handled (selected, navigated away, or impossible). */
export function clearSelectionRequest(): void {
  if (pending === null) return
  pending = null
  emit()
}

function getSnapshot(): SelectionRequestTarget | null {
  return pending
}

/** The range awaiting selection in the script, or null when nothing is pending. */
export function useSelectionRequest(): SelectionRequestTarget | null {
  return useSyncExternalStore(subscribeSelectionRequest, getSnapshot, getSnapshot)
}
