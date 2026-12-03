import { useSyncExternalStore } from 'react'
import type { SelectionRef } from './selection-prompt.js'

/**
 * The script selection currently waiting to be sent to PI. `ScriptView` owns
 * the editor snapshot and publishes it here; the chat panel (a sibling, not an
 * ancestor) renders it inside its composer. A module-level store is the whole
 * contract — no context plumbing, no React state duplication, no timers.
 */
export type SelectionContext = {
  episodeId: string
  /**
   * Starting block's type — the label chip. Sent messages carry it inside
   * `data-selection` as well (see `buildSelectionPrompt`); older messages saved
   * before that field existed simply render no chip.
   */
  blockType?: string
  preview: string
  anchors: SelectionRef[]
}

let current: SelectionContext | null = null
let explicitlyAttached = false
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function subscribeSelectionContext(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): SelectionContext | null {
  return current
}

/** Follow the live editor selection until the user explicitly attaches a quote. */
export function publishSelectionContext(next: SelectionContext | null): void {
  if (explicitlyAttached || next === current) return
  current = next
  emit()
}

export function attachSelectionContext(selection: SelectionContext): void {
  explicitlyAttached = true
  current = selection
  emit()
}

/** Drop the pending selection (composer remove, send, or the selection ending). */
export function clearSelectionContext(): void {
  explicitlyAttached = false
  publishSelectionContext(null)
}

/** The pending selection, or null when the composer has nothing to attach. */
export function useSelectionContext(): SelectionContext | null {
  return useSyncExternalStore(subscribeSelectionContext, getSnapshot, getSnapshot)
}
