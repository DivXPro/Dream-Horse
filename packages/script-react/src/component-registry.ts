import { useSyncExternalStore } from 'react'
import type { CSSProperties } from 'react'
import type { CharacterCardComponent } from './extensions/character-mention.js'
import type { DragGhostOptions } from './extensions/block-drag-handle.js'
import type { PickerComponents } from './extensions/heading-editor/pickers.js'

/**
 * Registry for the consumer-owned pieces of the editor UI. Register once at
 * app startup instead of threading props through every editor:
 *
 * ```ts
 * registerScriptComponents({
 *   characterCard: MyCharacterCard,
 *   pickers: { entityCombobox: MyEntityPicker },
 * })
 * ```
 *
 * Every entry is optional; omitted pieces keep the built-in behavior. Views
 * read the registry at render time and re-render on registration changes, so
 * late registration (e.g. code-split chunks) still takes effect.
 */
/**
 * Style injection for the script "paper" (the sheet the script text sits
 * on). Applied in React, so `style` is a regular `CSSProperties` object —
 * backgrounds may be colors, gradients, or images/patterns, e.g.
 * `style: { backgroundImage: 'url(/paper.png)', backgroundSize: '240px' }`.
 */
export type PaperStyle = {
  className?: string | undefined
  style?: CSSProperties | undefined
}

export type ScriptComponents = {
  /** Hover card for character mention tags. */
  characterCard?: CharacterCardComponent | undefined
  /** Picker overrides for the structured editors. */
  pickers?: PickerComponents | undefined
  /** Style overrides for the block-drag ghost card. */
  dragGhost?: DragGhostOptions | undefined
  /** Paper (editor sheet) style: background color/image/pattern, etc. */
  paper?: PaperStyle | undefined
}

let current: ScriptComponents = {}
const listeners = new Set<() => void>()

const notify = () => {
  for (const listener of listeners) listener()
}

/**
 * Merge `components` into the registry (per-key for `pickers`; `undefined`
 * values never wipe an existing entry). Returns an unregister function that
 * restores the previous registry state — tests should always call it.
 */
export function registerScriptComponents(
  components: ScriptComponents,
): () => void {
  const previous = current
  // Per-key merge for `pickers`; undefined values never wipe existing entries.
  const pickers: PickerComponents = { ...current.pickers }
  if (components.pickers?.optionSelect) pickers.optionSelect = components.pickers.optionSelect
  if (components.pickers?.entityCombobox) {
    pickers.entityCombobox = components.pickers.entityCombobox
  }
  current = {
    characterCard: components.characterCard ?? current.characterCard,
    dragGhost: components.dragGhost ?? current.dragGhost,
    paper: components.paper ?? current.paper,
    pickers,
  }
  notify()
  return () => {
    current = previous
    notify()
  }
}

/** Current registry contents. The object identity changes only on register. */
export function getScriptComponents(): ScriptComponents {
  return current
}

export function subscribeScriptComponents(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** React binding: re-renders the caller whenever the registry changes. */
export function useScriptComponents(): ScriptComponents {
  return useSyncExternalStore(subscribeScriptComponents, getScriptComponents)
}
