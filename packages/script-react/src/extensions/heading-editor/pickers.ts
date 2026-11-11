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
 * - Keep the popup NON-modal. A modal popup (Base UI's `modal` default) puts a
 *   full-viewport inert layer over the page, so a press aimed at another
 *   heading field is swallowed by that layer: it only closes the picker, and
 *   the user has to click twice to move between fields.
 * - When the optional `onTab` callback is supplied, a non-Shift Tab inside the
 *   popup is a field-skip intent: prevent its default focus movement, report
 *   `onTab`, and do not call `onChange` or `onClose` for that gesture. The
 *   popup MUST also carry `data-tab-skip` whenever `onTab` is supplied. The
 *   editor's document-capture listener runs before React's bubble handlers and
 *   uses this attribute to leave Tab to the picker instead of cycling the
 *   block type. Without `onTab`, omit both the callback handling and attribute
 *   to preserve the editor's normal Tab behavior.
 * - `EntityComboboxProps.commitOnOutsidePress` controls draft disposal when an
 *   outside press closes the popup. Its default `true` preserves manual-edit
 *   behavior (commit the draft); continuous input supplies `false`, meaning
 *   discard the draft and report only `onClose`. It does not change Tab: Tab
 *   never commits a draft when `onTab` is supplied.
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
