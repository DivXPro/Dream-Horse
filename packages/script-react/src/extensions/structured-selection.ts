import { useEffect } from 'react'
import type { RefObject } from 'react'

const DRAG_SLOP_PX = 4
const PERSISTENT_HIGHLIGHT = 'dl-text-selection'

type HighlightRegistryLike = {
  set(name: string, highlight: Highlight): void
  delete(name: string): void
}

function highlightRegistry(): HighlightRegistryLike | null {
  if (typeof CSS === 'undefined' || typeof Highlight === 'undefined') return null
  return (CSS as unknown as { highlights?: HighlightRegistryLike }).highlights ?? null
}

type CharRect = {
  node: Text
  index: number
  order: number
  top: number
  bottom: number
  left: number
  right: number
}

type TextPoint = { node: Text; offset: number; order: number }

/**
 * Per-character rects for the *visible* script text under the editor root.
 * Presentation artifacts (the transparent raw layer each structured node view
 * keeps for the caret, the scene number, the structured caret, the cue's
 * CONT'D marker, hidden fields) and picker chrome are excluded so a drag
 * selects exactly what the user reads.
 */
function collectCharRects(root: HTMLElement): CharRect[] {
  const rects: CharRect[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node: Node | null
  let order = 0
  while ((node = walker.nextNode())) {
    if (!(node instanceof Text) || node.data === '') continue
    const parent = node.parentElement
    if (
      !parent ||
      parent.closest(
        '.dl-scene-heading-content, .dl-character-cue-content, .dl-transition-content, ' +
          '.dl-scene-no, .dl-structured-caret, .dl-cue-contd, [hidden], ' +
          'button, input, textarea, select, [role="combobox"]',
      )
    ) {
      continue
    }
    for (let index = 0; index < node.data.length; index += 1) {
      const range = document.createRange()
      range.setStart(node, index)
      range.setEnd(node, index + 1)
      const rect = range.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) continue
      rects.push({
        node,
        index,
        order: order++,
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
      })
    }
  }
  return rects
}

/**
 * Map a viewport point to an insertion offset in the rendered text. The
 * nearest character wins; the point's side of that character's midpoint picks
 * the offset before or after it. Vertical distance dominates so a wrapped
 * line is matched before horizontal distance.
 */
function nearestPoint(rects: CharRect[], x: number, y: number): TextPoint | null {
  let best: CharRect | null = null
  let bestScore = Number.POSITIVE_INFINITY
  for (const rect of rects) {
    const vertical = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0
    const horizontal = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0
    const score = vertical * 10000 + horizontal
    if (score < bestScore) {
      bestScore = score
      best = rect
    }
  }
  if (!best) return null
  const after = x > (best.left + best.right) / 2
  return {
    node: best.node,
    offset: best.index + (after ? 1 : 0),
    order: best.order * 2 + (after ? 1 : 0),
  }
}

function applySelection(a: TextPoint, b: TextPoint): Range | null {
  const start = a.order <= b.order ? a : b
  const end = a.order <= b.order ? b : a
  if (start.node === end.node && start.offset === end.offset) return null
  // A re-render (e.g. a remote update) can detach the cached text nodes
  // mid-drag; skip rather than build a Range over a detached node.
  if (!start.node.isConnected || !end.node.isConnected) return null
  const range = document.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(end.node, end.offset)
  const selection = window.getSelection()
  if (!selection) return null
  selection.removeAllRanges()
  selection.addRange(range)
  return range
}

function selectedTextOf(rects: CharRect[], a: TextPoint, b: TextPoint): string {
  const lo = Math.min(a.order, b.order)
  const hi = Math.max(a.order, b.order)
  let text = ''
  let lastBlock: Element | null = null
  for (const rect of rects) {
    const charStart = rect.order * 2
    if (!(charStart + 1 > lo && charStart < hi)) continue
    const block = rect.node.parentElement?.closest('[data-block-type]') ?? null
    if (lastBlock && block !== lastBlock) text += '\n'
    text += rect.node.data[rect.index]
    lastBlock = block
  }
  return text
}

/**
 * Mouse text selection for a structured block (scene heading, character cue,
 * transition), including presses that start on its tail/empty sides.
 *
 * The visible text is a `contenteditable=false` formatted overlay; the
 * block's real editable text is a transparent layer underneath. Chromium's
 * native drag heuristics prefer that editable raw text, which makes
 * selections start on the wrong character, include the raw `内景` instead of
 * the rendered `内`, collapse on the inline caret, or fail entirely when the
 * press starts beside the formatted layer. This hook owns the press instead:
 * it prevents the native selection, maps start/end points to the nearest
 * rendered characters anywhere in the editor, and installs a real DOM Range.
 * Starting on a tail can therefore drag left through the block and up into
 * the previous block, and copying yields exactly what is visible.
 *
 * A press that does not move is left alone: the click still reaches the
 * segment (picker) or the line's tail (caret placement) handlers. A moved
 * press marks the wrapper with `data-text-selection`, which hides the
 * structured caret while the text is highlighted.
 */
export function useStructuredTextSelection(
  wrapperRef: RefObject<HTMLElement | null>,
  enabled = true,
): void {
  useEffect(() => {
    if (!enabled) return
    const wrapper = wrapperRef.current
    const root = wrapper?.closest('.ProseMirror')
    if (!wrapper || !(root instanceof HTMLElement)) return

    let start: { x: number; y: number; point: TextPoint | null } | null = null
    let dragging = false
    let rects: CharRect[] | null = null
    let selectedText: string | null = null
    let selectedRange: Range | null = null
    let selectedFormatted: HTMLElement[] = []

    const clearPersistentHighlight = () => {
      highlightRegistry()?.delete(PERSISTENT_HIGHLIGHT)
    }

    const paintPersistentHighlight = () => {
      const registry = highlightRegistry()
      if (
        !registry ||
        !selectedRange ||
        !selectedRange.startContainer.isConnected ||
        !selectedRange.endContainer.isConnected
      ) {
        return
      }
      registry.set(PERSISTENT_HIGHLIGHT, new Highlight(selectedRange))
    }

    const clearSelectedText = () => {
      wrapper.removeAttribute('data-text-selection')
      selectedText = null
      selectedRange = null
      clearPersistentHighlight()
      for (const el of selectedFormatted) el.removeAttribute('data-text-selected')
      selectedFormatted = []
    }

    const clearDrag = () => {
      document.removeEventListener('mousemove', onMove, true)
      document.removeEventListener('mouseup', onUp, true)
      document.removeEventListener('pointercancel', clearDrag, true)
      start = null
      dragging = false
      rects = null
    }

    const onUp = () => {
      if (!dragging) clearSelectedText()
      clearDrag()
    }

    const onMove = (event: MouseEvent) => {
      if (!start) return
      if (!dragging) {
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) <= DRAG_SLOP_PX) return
        dragging = true
        wrapper.setAttribute('data-text-selection', '')
      }
      if (!rects || !start.point) return
      const end = nearestPoint(rects, event.clientX, event.clientY)
      if (!end) return
      selectedRange = applySelection(start.point, end)
      selectedText = selectedTextOf(rects, start.point, end)
      const lo = Math.min(start.point.order, end.order)
      const hi = Math.max(start.point.order, end.order)
      const startBlock = start.point.node.parentElement?.closest('[data-block-type]')
      const endBlock = end.node.parentElement?.closest('[data-block-type]')
      if (startBlock !== endBlock) {
        // A DOM Selection cannot visually include contenteditable=false
        // formatted text when its other end is editable. Highlight those
        // rendered runs separately so the whole cross-block selection reads
        // as selected; the custom copy below supplies the matching text.
        const formatted = new Set<HTMLElement>()
        for (const rect of rects) {
          const charStart = rect.order * 2
          if (!(charStart + 1 > lo && charStart < hi)) continue
          const el = rect.node.parentElement?.closest<HTMLElement>(
            '.dl-scene-heading-formatted, .dl-cue-formatted, .dl-transition-formatted',
          )
          if (el) formatted.add(el)
        }
        for (const el of selectedFormatted) if (!formatted.has(el)) el.removeAttribute('data-text-selected')
        for (const el of formatted) el.setAttribute('data-text-selected', '')
        selectedFormatted = [...formatted]
      } else {
        for (const el of selectedFormatted) el.removeAttribute('data-text-selected')
        selectedFormatted = []
      }
    }

    const onDown = (event: MouseEvent) => {
      if (event.button !== 0) return
      clearSelectedText()
      // Field pickers render their input/trigger inside the block. They are
      // real controls: leave their press to the browser so clicking the input
      // places its caret and the trigger opens/closes normally. (The rendered
      // text itself is spans — role=button segments included — so it still
      // goes through the custom selection below.)
      const target = event.target
      if (
        target instanceof Element &&
        target.closest('input, textarea, select, button, [role="combobox"]')
      ) {
        return
      }
      event.preventDefault()
      rects = collectCharRects(root)
      start = {
        x: event.clientX,
        y: event.clientY,
        point: nearestPoint(rects, event.clientX, event.clientY),
      }
      dragging = false
      document.addEventListener('mousemove', onMove, true)
      document.addEventListener('mouseup', onUp, true)
      document.addEventListener('pointercancel', clearDrag, true)
    }

    const onSelectionChange = () => {
      if (!wrapper.hasAttribute('data-text-selection')) return
      // Focus moving into the selection bar or the agent composer is not the
      // end of the selection: keep the DOM range and its painted highlight
      // until the user returns to the editor or starts another selection.
      const active = document.activeElement
      if (active instanceof Node && !root.contains(active)) return
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed || !root.contains(selection.anchorNode)) {
        clearSelectedText()
      }
    }

    const onCopy = (event: ClipboardEvent) => {
      if (!selectedText) return
      const target = event.target
      if (!(target instanceof Node) || !root.contains(target)) return
      event.preventDefault()
      event.clipboardData?.setData('text/plain', selectedText)
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (!selectedText) return
      const target = event.target
      if (!(target instanceof Node) || !root.contains(target)) return
      // Modifier keys alone (notably the Meta keydown before Cmd+C) must not
      // drop the selection before the copy event reads it.
      if (['Meta', 'Shift', 'Control', 'Alt', 'CapsLock'].includes(event.key)) return
      const copying = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c'
      if (!copying) clearSelectedText()
    }

    const onOutsideDown = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Node) || wrapper.contains(target)) return
      // Controls outside the editor (the selection bar, the agent composer)
      // belong to this selection. Only a press on another part of the script
      // ends it.
      if (root.contains(target)) clearSelectedText()
    }

    const onEditorFocus = () => clearPersistentHighlight()
    const onEditorBlur = () => paintPersistentHighlight()

    wrapper.addEventListener('mousedown', onDown, true)
    root.addEventListener('focus', onEditorFocus)
    root.addEventListener('blur', onEditorBlur)
    document.addEventListener('selectionchange', onSelectionChange)
    document.addEventListener('copy', onCopy)
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('mousedown', onOutsideDown, true)
    return () => {
      wrapper.removeEventListener('mousedown', onDown, true)
      root.removeEventListener('focus', onEditorFocus)
      root.removeEventListener('blur', onEditorBlur)
      document.removeEventListener('selectionchange', onSelectionChange)
      document.removeEventListener('copy', onCopy)
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('mousedown', onOutsideDown, true)
      clearDrag()
      clearSelectedText()
    }
  }, [wrapperRef, enabled])
}
