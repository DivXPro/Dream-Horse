import type { Editor } from '@tiptap/core'
import type { BlockId, SceneId } from '@dreamloom/script-core'
import { NodeSelection } from '@tiptap/pm/state'
import { interactiveStructure, revealInteractiveBlock } from '../extensions/interactive-structure.js'

const FLASH_CLASS = 'dl-locate-flash'
const FLASH_MS = 1200
const flashes = new WeakMap<Editor, { dom: HTMLElement; timer: ReturnType<typeof setTimeout> }>()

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
  if (dom) flashBlock(editor, dom)
}

function flashBlock(editor: Editor, dom: HTMLElement) {
  const previous = flashes.get(editor)
  if (previous) {
    clearTimeout(previous.timer)
    previous.dom.classList.remove(FLASH_CLASS)
  }
  dom.scrollIntoView?.({ block: 'start' })
  dom.classList.add(FLASH_CLASS)
  flashes.set(editor, {
    dom,
    timer: setTimeout(() => {
      dom.classList.remove(FLASH_CLASS)
      flashes.delete(editor)
    }, FLASH_MS),
  })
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

export function locateBlock(editor: Editor, blockId: BlockId): boolean {
  if (editor.isDestroyed) return false
  const { rows, byId } = interactiveStructure(editor.state.doc)
  const index = byId.get(blockId)
  if (index === undefined) return false
  const { node, pos } = rows[index]!
  revealInteractiveBlock(editor, index)
  const dom = blockElement(editor, pos)
  if (!dom?.hasAttribute('data-block-type')) return false
  if (node.isTextblock) {
    editor.commands.focus(pos + 1)
  } else if (NodeSelection.isSelectable(node)) {
    editor.commands.setNodeSelection(pos)
    editor.commands.focus(null, { scrollIntoView: false })
  }
  flashBlock(editor, dom)
  return true
}
