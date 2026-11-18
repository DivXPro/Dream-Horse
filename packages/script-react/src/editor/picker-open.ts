import { useLayoutEffect } from 'react'
import type { Editor } from '@tiptap/core'

/** Root-level marker consumed by styles.css instead of a `:has()` selector. */
export const PICKER_OPEN_CLASS = 'dl-picker-open'

const openCounts = new WeakMap<Editor, number>()

/**
 * Mirrors "a field picker is open" onto the editor root.
 *
 * CSS needs the state of any descendant picker to hide the editor-wide virtual
 * cursor. Expressing that with `.ProseMirror:has([data-picker-open])` makes
 * every DOM insertion invalidate the editor's `:has()` state; mounting the
 * hundreds of React node views then recalculates styles for the whole document
 * once per node view (seconds of frozen UI on a feature-length script).
 * A plain class on the root keeps the selector cheap.
 */
export function useEditorPickerOpen(editor: Editor, open: boolean): void {
  useLayoutEffect(() => {
    if (!open) return
    const dom = editor.view?.dom
    if (!dom) return
    const count = (openCounts.get(editor) ?? 0) + 1
    openCounts.set(editor, count)
    dom.classList.add(PICKER_OPEN_CLASS)
    return () => {
      const remaining = (openCounts.get(editor) ?? 1) - 1
      if (remaining > 0) {
        openCounts.set(editor, remaining)
        return
      }
      openCounts.delete(editor)
      dom.classList.remove(PICKER_OPEN_CLASS)
    }
  }, [editor, open])
}
