import { useSyncExternalStore } from 'react'
import type { CSSProperties } from 'react'
import type { PropId } from '@dreamloom/script-core'
import type { PropCardComponent } from './extensions/prop-mention.js'
import type { CharacterCardComponent } from './extensions/character-mention.js'
import type { BlockDragStyles } from './extensions/block-drag-handle.js'
import type { PickerComponents } from './extensions/heading-editor/pickers.js'
import type { FormatPanelComponent } from './components/FormatPanel.js'
import type { SelectionActionBarComponent } from './components/SelectionActionBar.js'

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

/**
 * Host-owned prop creation flow (e.g. the app's EntityEditDrawer). The host
 * MUST call exactly one of `onCreated` (prop saved) / `onClose` (flow aborted)
 * when the flow finishes, so the editor can bind or dismiss the pending
 * reference and restore the previous writing position.
 */
export type CreatePropArgs = {
  /** Prefilled name: the typed @query or the mention's current display name. */
  name: string
  /** Called once after save with the actual persisted identity and name. Legacy ID-only hosts remain supported. */
  onCreated: (created: { id: PropId; name: string } | PropId) => void
  /** Called when the host closes the create flow without saving. */
  onClose: () => void
}

/**
 * Host actions for prop mentions. `createProp` backs the unified @
 * suggestion's explicit creation entry; the tag itself no longer offers a
 * host-action menu (变更引用 = 删除后重新录入,host card 的编辑入口走
 * `propCard` 注册槽)。
 */
export type PropActions = {
  /** Open the host prop creation flow. */
  createProp?: ((args: CreatePropArgs) => void) | undefined
}

export type ScriptComponents = {
  /**
   * Hover card for character mention tags. Omit to use the built-in
   * DefaultCharacterCard (name/bio/profile fields from the dictionary).
   */
  characterCard?: CharacterCardComponent | undefined
  /**
   * Hover card for prop mention tags. Omit to use the built-in
   * DefaultPropCard (name/category/description from the dictionary).
   */
  propCard?: PropCardComponent | undefined
  /** Picker overrides for the structured editors. */
  pickers?: PickerComponents | undefined
  /**
   * Style overrides for block dragging, per visual piece: the floating ghost
   * card, the drop-target line, the in-place shade, and the gutter grip
   * (including its icon). Omitted pieces keep the built-in look.
   */
  blockDrag?: BlockDragStyles | undefined
  /** Paper (editor sheet) style: background color/image/pattern, etc. */
  paper?: PaperStyle | undefined
  /**
   * Selection "turn into" panel. The package keeps the show/hide mechanics
   * and the anchored shell; the component owns the panel content. Omit to use
   * the built-in panel.
   */
  formatPanel?: FormatPanelComponent | undefined
  /**
   * Floating bar over a text selection. The package keeps the selection
   * snapshot, the show/hide mechanics and the shortcut; the component owns the
   * bar's content and decides whether a given selection deserves a bar. Omit
   * to use the built-in bar.
   */
  selectionActions?: SelectionActionBarComponent | undefined
  /** Host actions for prop mentions (新建道具 flow). */
  propActions?: PropActions | undefined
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
  const blockDrag: BlockDragStyles = { ...current.blockDrag }
  if (components.blockDrag?.ghost) blockDrag.ghost = components.blockDrag.ghost
  if (components.blockDrag?.dropLine) blockDrag.dropLine = components.blockDrag.dropLine
  if (components.blockDrag?.shade) blockDrag.shade = components.blockDrag.shade
  if (components.blockDrag?.handle) blockDrag.handle = components.blockDrag.handle
  if (components.blockDrag?.typeIcon) blockDrag.typeIcon = components.blockDrag.typeIcon
  if (components.blockDrag?.typeHandle) blockDrag.typeHandle = components.blockDrag.typeHandle
  // Per-key merge for `propActions`; undefined values never wipe existing entries.
  const propActions: PropActions = { ...current.propActions }
  if (components.propActions?.createProp) {
    propActions.createProp = components.propActions.createProp
  }
  current = {
    characterCard: components.characterCard ?? current.characterCard,
    propCard: components.propCard ?? current.propCard,
    blockDrag,
    formatPanel: components.formatPanel ?? current.formatPanel,
    selectionActions: components.selectionActions ?? current.selectionActions,
    paper: components.paper ?? current.paper,
    pickers,
    propActions,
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
