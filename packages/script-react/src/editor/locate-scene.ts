import type { Editor } from '@tiptap/core'
import type { SceneId } from '@dreamloom/script-core'

const FLASH_CLASS = 'dl-locate-flash'
const FLASH_MS = 1200
const flashTimers = new WeakMap<Editor, ReturnType<typeof setTimeout>>()

/**
 * Resolve the visible block element for a PM position. React node views wrap
 * their content in an extra `.react-renderer` container, and that container —
 * not the `[data-block-type]` element inside it — is what `nodeDOM` returns.
 */
function blockElement(editor: Editor, from: number): HTMLElement | null {
  const raw = editor.view.nodeDOM(from)
  if (!(raw instanceof HTMLElement)) return null
  if (raw.hasAttribute('data-block-type')) return raw
  return raw.querySelector<HTMLElement>('[data-block-type]') ?? raw
}

/**
 * Pin a scene-heading node (at PM position `from`) to the top of the editor's
 * scroll container, drop the caret inside its text, and flash it once. Focus
 * first so tiptap's own scroll brings the caret into view; the explicit
 * `block: 'start'` scroll then wins and pins the heading to the top
 * (`scroll-margin-top` in styles.css keeps it off the container edge).
 */
export function locateSceneHeading(editor: Editor, from: number): void {
  const dom = blockElement(editor, from)
  editor.commands.focus(from + 1)
  if (!dom) return
  dom.scrollIntoView({ block: 'start' })
  dom.classList.add(FLASH_CLASS)
  const previous = flashTimers.get(editor)
  if (previous) clearTimeout(previous)
  flashTimers.set(
    editor,
    setTimeout(() => dom.classList.remove(FLASH_CLASS), FLASH_MS),
  )
}

/**
 * Locate a scene by id: find its sceneHeading node and pin/flash it. Returns
 * false when the scene is not in the document (stale route, wrong episode).
 */
export function locateScene(editor: Editor, sceneId: SceneId): boolean {
  let from: number | undefined
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'sceneHeading' && node.attrs.sceneId === sceneId) {
      from = pos
      return false
    }
    return true
  })
  if (from === undefined) return false
  locateSceneHeading(editor, from)
  return true
}
