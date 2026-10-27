import type { OptionSelectComponent } from './OptionSelect.js'
import type { EntityComboboxComponent } from './EntityCombobox.js'

/**
 * Externally injected picker components for the structured editors (scene
 * heading fields, character cue). Any entry left undefined falls back to the
 * built-in Base UI implementation.
 *
 * Contract an injected picker must keep:
 * - The popup must render OUTSIDE the ProseMirror content (a body portal):
 *   DOM mutations inside a block are read by ProseMirror as external edits
 *   and trigger a node-view rebuild, resetting editing state.
 * - Report `onClose` on EVERY dismissal path (pick, Esc, outside press) — the
 *   node view's editing state depends on it. Duplicate or delayed reports
 *   from a field whose session already ended are ignored (the node view
 *   scopes every report to the field session that mounted the picker).
 * - Keep the `dl-option-popup` class on the popup element: the node view's
 *   focusout logic treats focus inside it as internal to the editing session
 *   (see popup-focus.ts).
 * - `OptionItem.description` (optional) is a second-line explanation the
 *   built-in renders gray and one size smaller; injected pickers may ignore
 *   it (used by the transition kind picker).
 */
export type PickerComponents = {
  /** Fixed-option picker (scene heading I/O and time-of-day fields). */
  optionSelect?: OptionSelectComponent
  /** Dictionary-backed entity picker (heading location, character cue name). */
  entityCombobox?: EntityComboboxComponent
}
