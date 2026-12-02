import { Extension } from '@tiptap/core'
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { EditorView } from '@tiptap/pm/view'
import { isChoiceBoundary, isInteractiveBlock } from '@dreamloom/script-core'
import type { BlockId } from '@dreamloom/script-core'
import { getScriptComponents } from '../component-registry.js'
import { blockTypeLabel } from './block-convert.js'
import type { ConvertibleBlockType } from './block-convert.js'
import { bindChoiceParents, interactiveKey, interactiveStructure } from './interactive-structure.js'
import { tEditor } from '../i18n/index.js'

export const BLOCK_FORMAT_MENU_EVENT = 'dl-block-format-menu'
export const BLOCK_FORMAT_MENU_STATE_EVENT = 'dl-block-format-menu-state'

type BlockFormatMenuState = {
  activePos: number | null
}

/**
 * Block drag handle, modeled on laper.ai: a six-dot grip appears in the left
 * gutter of the hovered top-level block; dragging it floats a ghost image of
 * the selected blocks (cloned DOM, blurred white card), dims the originals,
 * shows a 2px insertion line at the drop target, and moves the blocks on drop.
 *
 * All DOM (handle, drop line, ghost) lives OUTSIDE the ProseMirror content so
 * it never participates in rendering or document mutations.
 */

export const blockDragHandlePluginKey = new PluginKey('blockDragHandle')

/** Six-dot grip (laper's DraggableSixDots): two columns of three dots. */
const GRIP_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" stroke="currentColor" stroke-width="2" stroke-linecap="round">' +
  '<path d="M7.5 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/>' +
  '<path d="M7.5 13a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/>' +
  '<path d="M7.5 20a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/>' +
  '<path d="M16.5 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/>' +
  '<path d="M16.5 13a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/>' +
  '<path d="M16.5 20a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/>' +
  '</svg>'

type DraggedBlocks = {
  pos: number
  end: number
  doms: HTMLElement[]
  optionId?: BlockId
}

/**
 * Customization for the drag ghost card, exposed as the `dragGhost` prop on
 * `ScriptEditor`. `className` is appended to the ghost element; `style` entries
 * are camelCase CSSOM properties assigned onto `ghost.style` (values must be
 * strings with units, e.g. `'8px'`).
 */
/** Style injection for one piece of drag chrome (CSSOM string values). */
export type DragChromeStyle = {
  className?: string | undefined
  style?: Record<string, string> | undefined
}

/** Kept as a readable alias: the ghost card is one piece of drag chrome. */
export type DragGhostOptions = DragChromeStyle

/** The grip handle additionally accepts replacement SVG markup. */
export type DragHandleStyle = DragChromeStyle & {
  /** SVG (or any) markup replacing the default six-dot grip icon. */
  icon?: string | undefined
}

/** Every injectable visual of block dragging, per piece. */
export type BlockDragStyles = {
  /** The floating ghost card (cloned block preview). */
  ghost?: DragChromeStyle | undefined
  /** The 2px insertion line at the drop target. */
  dropLine?: DragChromeStyle | undefined
  /** The tinted overlay marking the dragged block in place. */
  shade?: DragChromeStyle | undefined
  /** The gutter grip (className/style/icon). */
  handle?: DragHandleStyle | undefined
  /** SVG markup for the hovered block's format icon. */
  typeIcon?: ((type: ConvertibleBlockType) => string) | undefined
  /** The gutter format button (className/style). */
  typeHandle?: DragChromeStyle | undefined
}

/** Apply a registered chrome style onto one of our elements. */
function applyChromeStyle(
  element: HTMLElement,
  baseClass: string,
  custom: DragChromeStyle | undefined,
) {
  element.className = custom?.className ? `${baseClass} ${custom.className}` : baseClass
  if (custom?.style) Object.assign(element.style, custom.style)
}

/**
 * Build the ghost card floating with the cursor during a block drag: clones
 * of the block DOM inside the default blurred white card, plus any custom
 * class/style overrides.
 */
export function createGhostElement(
  source: HTMLElement | HTMLElement[],
  options?: DragChromeStyle,
): HTMLDivElement {
  const ghost = document.createElement('div')
  ghost.className = 'dl-block-drag-ghost'
  if (options?.className) ghost.classList.add(options.className)
  for (const block of Array.isArray(source) ? source : [source]) {
    const rect = block.getBoundingClientRect()
    const clone = block.cloneNode(true) as HTMLElement
    clone.style.width = `${rect.width}px`
    clone.style.margin = '0'
    ghost.appendChild(clone)
  }
  if (options?.style) Object.assign(ghost.style, options.style)
  return ghost
}

/** Move a contiguous range of top-level blocks to a document block boundary. */
export function moveBlocksTransaction(
  state: EditorState,
  dragPos: number,
  dragEnd: number,
  dropPos: number,
): Transaction | null {
  if (!state.doc.nodeAt(dragPos) || dragEnd > state.doc.content.size) return null
  if (dropPos >= dragPos && dropPos <= dragEnd) return null
  const slice = state.doc.slice(dragPos, dragEnd)
  const tr = state.tr.delete(dragPos, dragEnd)
  const insertPos = tr.mapping.map(dropPos, -1)
  tr.insert(insertPos, slice.content)
  const movedGroups = new Set<BlockId>()
  let movesChoiceBoundary = false
  slice.content.forEach((node) => {
    if (isChoiceBoundary(node.type.name)) movesChoiceBoundary = true
    if (node.type.name === 'choiceGroup') movedGroups.add(node.attrs.blockId as BlockId)
  })
  if (movedGroups.size > 0) bindChoiceParents(tr, (blockId) => movedGroups.has(blockId))
  if (movesChoiceBoundary) tr.setMeta(interactiveKey, { edit: true })
  const moved = tr.doc.nodeAt(insertPos)
  if (moved?.isTextblock) {
    tr.setSelection(TextSelection.create(tr.doc, insertPos + 1))
  } else if (moved && NodeSelection.isSelectable(moved)) {
    tr.setSelection(NodeSelection.create(tr.doc, insertPos))
  }
  return tr
}

/**
 * Build the transaction moving the top-level block starting at `dragPos` to
 * `dropPos` (a document position between two top-level blocks). Returns null
 * when the move is a no-op (dropping back into the block's own span). The
 * caret lands inside the moved block so the user keeps context.
 */
export function moveBlockTransaction(
  state: EditorState,
  dragPos: number,
  dropPos: number,
): Transaction | null {
  const node = state.doc.nodeAt(dragPos)
  if (!node) return null
  return moveBlocksTransaction(state, dragPos, dragPos + node.nodeSize, dropPos)
}

/** Resolve the top-level block under the given client coordinates. */
function blockAtCoords(
  view: EditorView,
  coords: { left: number; top: number },
): { pos: number; dom: HTMLElement } | null {
  // posAtCoords walks the root's elementFromPoint, which does not exist in
  // jsdom — an unresolvable coordinate simply means "no block under the
  // pointer", so degrade to null instead of throwing inside the event
  // listener (vitest counts that as an uncaught exception and fails the run).
  let result: { pos: number; inside: number } | null
  try {
    result = view.posAtCoords(coords)
  } catch {
    return null
  }
  if (!result) return null
  const $pos = view.state.doc.resolve(
    Math.min(result.pos, view.state.doc.content.size),
  )
  if ($pos.depth < 1) {
    // Between blocks: `posAtCoords` landed on a block boundary. The resolved
    // position sits right before the next block (or after the last one).
    if ($pos.pos >= view.state.doc.content.size) {
      const last = view.state.doc.lastChild
      if (!last) return null
      const pos = view.state.doc.content.size - last.nodeSize
      const dom = view.nodeDOM(pos)
      return dom instanceof HTMLElement ? { pos, dom } : null
    }
    const pos = $pos.pos
    const dom = view.nodeDOM(pos)
    return dom instanceof HTMLElement ? { pos, dom } : null
  }
  const pos = $pos.before(1)
  const dom = view.nodeDOM(pos)
  return dom instanceof HTMLElement ? { pos, dom } : null
}

class BlockDragHandleView {
  private readonly editor: EditorView
  private container: HTMLElement | null = null
  private readonly handle: HTMLButtonElement
  private readonly typeHandle: HTMLButtonElement
  private readonly dragIcon: HTMLSpanElement
  private readonly dragTooltip: HTMLSpanElement
  private readonly typeIcon: HTMLSpanElement
  private readonly typeTooltip: HTMLSpanElement
  private readonly dropLine: HTMLDivElement
  private readonly shades: HTMLDivElement[] = []
  private hoveredPos: number | null = null
  private hoveredType: ConvertibleBlockType | null = null
  /** Icon HTML cached per hovered block type (host styles change via registration, not per-mousemove). */
  private hoveredIconHtml: string | null = null
  private menuOpen = false
  private dragged: DraggedBlocks | null = null
  private ghost: HTMLDivElement | null = null
  private hideTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * Hover tracking scope. The handle lives in the gutter LEFT of the text
   * column, outside the ProseMirror element, so tracking mousemove only on
   * `view.dom` would never reveal it when the mouse approaches through the
   * gutter. Track the whole editor pane instead.
   */
  private hoverScope: HTMLElement | null = null
  private attachPoll: number | null = null

  constructor(view: EditorView, private readonly scoped: boolean) {
    this.editor = view

    this.typeHandle = document.createElement('button')
    this.typeHandle.type = 'button'
    this.typeHandle.className = 'dl-block-type-handle'
    this.typeHandle.setAttribute('data-testid', 'dl-block-type-handle')
    this.typeHandle.draggable = false
    this.typeHandle.contentEditable = 'false'
    this.typeHandle.tabIndex = -1
    this.typeHandle.setAttribute('aria-hidden', 'true')

    this.typeIcon = document.createElement('span')
    this.typeIcon.className = 'dl-block-type-icon'
    this.typeIcon.setAttribute('aria-hidden', 'true')

    this.typeTooltip = document.createElement('span')
    this.typeTooltip.className = 'dl-block-type-tooltip'
    this.typeTooltip.setAttribute('role', 'tooltip')
    this.typeHandle.append(this.typeIcon, this.typeTooltip)

    this.handle = document.createElement('button')
    this.handle.type = 'button'
    this.handle.className = 'dl-block-drag-handle'
    this.handle.setAttribute('aria-label', tEditor('dragHandle.reorder'))
    this.handle.setAttribute('data-testid', 'dl-block-drag-handle')
    this.handle.draggable = true
    this.handle.contentEditable = 'false'

    this.dragIcon = document.createElement('span')
    this.dragIcon.className = 'dl-block-drag-icon'
    this.dragIcon.setAttribute('aria-hidden', 'true')
    this.dragIcon.innerHTML = GRIP_SVG

    this.dragTooltip = document.createElement('span')
    this.dragTooltip.className = 'dl-block-drag-tooltip'
    this.dragTooltip.setAttribute('role', 'tooltip')
    this.handle.append(this.dragIcon, this.dragTooltip)

    this.dropLine = document.createElement('div')
    this.dropLine.className = 'dl-block-drop-line'
    this.dropLine.setAttribute('data-testid', 'dl-block-drop-line')
    this.dropLine.hidden = true

    // The plugin view is constructed while tiptap/react still holds the
    // editor DOM in a DETACHED temporary wrapper; EditorContent re-parents
    // it into the page afterwards. Attach lazily once connected, and re-check
    // on every update in case the wrapper is swapped again later.
    this.ensureAttached()
    if (!this.container) this.pollAttach()

    view.dom.addEventListener('dragover', this.onDragOver)
    view.dom.addEventListener('dragleave', this.onDragLeave)
    // Capture phase: ProseMirror's own drop listener (registered earlier)
    // would otherwise insert the drag's text/plain payload into the document
    // before our handler runs.
    view.dom.addEventListener('drop', this.onDrop, true)
    view.dom.addEventListener(BLOCK_FORMAT_MENU_STATE_EVENT, this.onFormatMenuState)
    this.typeHandle.addEventListener('mouseenter', this.onHandleEnter)
    this.typeHandle.addEventListener('mouseleave', this.onEditorLeave)
    this.handle.addEventListener('click', this.onHandleClick)
    this.handle.addEventListener('mouseenter', this.onHandleEnter)
    this.handle.addEventListener('mouseleave', this.onEditorLeave)
    this.handle.addEventListener('dragstart', this.onDragStart)
    this.handle.addEventListener('dragend', this.onDragEnd)
  }

  private onHandleClick = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (this.hoveredPos === null) return
    const node = this.editor.state.doc.nodeAt(this.hoveredPos)
    if (!node) return
    this.editor.dispatch(
      this.editor.state.tr.setSelection(
        TextSelection.create(this.editor.state.doc, this.hoveredPos + 1),
      ),
    )
    const rect = this.handle.getBoundingClientRect()
    this.editor.dom.dispatchEvent(
      new CustomEvent(BLOCK_FORMAT_MENU_EVENT, {
        bubbles: true,
        detail: {
          blockId: (node.attrs.blockId as string | null | undefined) ?? null,
          pos: this.hoveredPos,
          anchor: {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
          },
        },
      }),
    )
  }

  private onFormatMenuState = (event: Event) => {
    const detail = (event as CustomEvent<{ open?: boolean; pos?: number }>).detail
    this.setMenuOpen(detail?.open === true, detail?.pos)
  }

  private setMenuOpen = (open: boolean, pos?: number) => {
    this.menuOpen = open
    if (open) {
      const activePos = pos ?? this.hoveredPos
      if (activePos === null || activePos === undefined) return
      this.cancelHide()
      this.handle.dataset.menuOpen = 'true'
      this.editor.dispatch(
        this.editor.state.tr.setMeta(blockDragHandlePluginKey, { activePos }),
      )
    } else {
      delete this.handle.dataset.menuOpen
      this.editor.dispatch(
        this.editor.state.tr.setMeta(blockDragHandlePluginKey, { activePos: null }),
      )
      this.scheduleHide()
    }
  }

  private pollAttach = () => {
    this.attachPoll = requestAnimationFrame(() => {
      this.attachPoll = null
      this.ensureAttached()
      if (!this.container) this.pollAttach()
    })
  }

  /**
   * Attach the chrome (handle/drop line/shade) and the hover listeners to the
   * editor's CURRENT parent. No-op while the editor DOM is detached, and
   * re-attaches if the parent element changes (React re-mounts).
   */
  private ensureAttached() {
    const parent = this.editor.dom.parentElement
    if (!this.editor.dom.isConnected || !parent) return
    if (this.container === parent && this.hoverScope) return
    if (this.hoverScope) {
      this.hoverScope.removeEventListener('mousemove', this.onMouseMove)
      this.hoverScope.removeEventListener('mouseleave', this.onEditorLeave)
    }
    // The handle and drop line are positioned against the editor's offset
    // parent; make sure that ancestor is a positioning context.
    if (getComputedStyle(parent).position === 'static') {
      parent.style.position = 'relative'
    }
    parent.appendChild(this.typeHandle)
    parent.appendChild(this.handle)
    parent.appendChild(this.dropLine)
    this.container = parent
    applyChromeStyle(this.typeHandle, 'dl-block-type-handle', getScriptComponents().blockDrag?.typeHandle)
    const handleStyle = getScriptComponents().blockDrag?.handle
    applyChromeStyle(this.handle, 'dl-block-drag-handle', handleStyle)
    this.dragIcon.innerHTML = handleStyle?.icon ?? GRIP_SVG
    const pane = this.editor.dom.closest('.dl-editor-pane')
    this.hoverScope = pane instanceof HTMLElement ? pane : parent
    this.hoverScope.addEventListener('mousemove', this.onMouseMove)
    this.hoverScope.addEventListener('mouseleave', this.onEditorLeave)
  }

  private positionHandle(blockPos: number, blockDom: HTMLElement) {
    if (!this.container) return
    const type = this.editor.state.doc.nodeAt(blockPos)?.type.name
    if (!type || type === 'choiceJoin' || (this.scoped && type === 'sceneHeading')) {
      this.hideHandle()
      return
    }
    this.cancelHide()
    const containerRect = this.container.getBoundingClientRect()
    // 对齐文字行而不是包裹层顶边:flow-root 包裹层(.react-renderer /
    // .dl-block-flow)内含块的上外边距(场次块 22pt),直接量包裹层会让
    // handle 悬在文字上方一大截;内层 [data-block-type] 元素的顶边才是
    // 第一行文字。无内层块(兜底)时退回包裹层。
    const contentDom = blockDom.querySelector<HTMLElement>('[data-block-type]') ?? blockDom
    const rect = contentDom.getBoundingClientRect()
    this.handle.style.top = `${rect.top - containerRect.top + 2}px`
    this.handle.style.left = `${rect.left - containerRect.left - 26}px`
    this.typeHandle.style.top = this.handle.style.top
    this.typeHandle.style.left = `${rect.left - containerRect.left - 50}px`
    if (isInteractiveBlock(type)) {
      delete this.typeHandle.dataset.visible
    } else {
      const format = type as ConvertibleBlockType
      if (this.hoveredType !== format) {
        this.hoveredIconHtml = getScriptComponents().blockDrag?.typeIcon?.(format) ?? null
        if (this.hoveredIconHtml) this.typeIcon.innerHTML = this.hoveredIconHtml
        this.hoveredType = format
      }
      const label = blockTypeLabel(format)
      if (!this.hoveredIconHtml) this.typeIcon.textContent = label.slice(0, 1)
      this.typeTooltip.textContent = label
      this.typeHandle.setAttribute('aria-label', tEditor('dragHandle.chooseType')(label))
      this.typeHandle.dataset.visible = 'true'
    }
    const reorderLabel = tEditor('dragHandle.reorder')
    this.dragTooltip.textContent = reorderLabel
    this.handle.setAttribute('aria-label', reorderLabel)
    this.hoveredPos = blockPos
    this.handle.dataset.visible = 'true'
  }

  /**
   * Horizontal bounds of the text column inside ProseMirror's padding.
   * `posAtCoords` uses `elementFromPoint`; probing the gutter can therefore
   * hit our own handle (a sibling of the editor content) and fall back to the
   * document boundary — which used to alternate the handle with block 0.
   */
  private contentColumnBounds(): { left: number; right: number } {
    const dom = this.editor.dom
    const rect = dom.getBoundingClientRect()
    const style = getComputedStyle(dom)
    const paddingLeft = Number.parseFloat(style.paddingLeft) || 0
    const paddingRight = Number.parseFloat(style.paddingRight) || 0
    const left = rect.left + dom.clientLeft + paddingLeft
    return {
      left,
      right: left + dom.clientWidth - paddingLeft - paddingRight,
    }
  }

  private hideHandle = () => {
    if (this.menuOpen) return
    delete this.typeHandle.dataset.visible
    delete this.handle.dataset.visible
    this.hoveredPos = null
    this.hoveredType = null
    this.hoveredIconHtml = null
  }

  private cancelHide = () => {
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer)
      this.hideTimer = null
    }
  }

  private scheduleHide = () => {
    this.cancelHide()
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null
      if (!this.dragged) this.hideHandle()
    }, 150)
  }

  private onMouseMove = (event: MouseEvent) => {
    if (!this.editor.editable || this.dragged) return
    this.cancelHide()
    // Ignore the area above/below the text column (toolbar etc.): posAtCoords
    // would clamp to the nearest block and show a stale handle.
    const editorRect = this.editor.dom.getBoundingClientRect()
    if (event.clientY < editorRect.top || event.clientY > editorRect.bottom) {
      this.scheduleHide()
      return
    }
    // In the gutter (or over the gutter chrome), probe just inside the text
    // column so the block at the mouse's height is found. Never probe the
    // editor padding: `posAtCoords` resolves that to the document boundary.
    const column = this.contentColumnBounds()
    const columnLeft = column.left + 4
    const columnRight = Math.max(columnLeft, column.right - 4)
    const left = Math.min(Math.max(event.clientX, columnLeft), columnRight)
    const block = blockAtCoords(this.editor, { left, top: event.clientY })
    if (!block) {
      this.scheduleHide()
      return
    }
    this.positionHandle(block.pos, block.dom)
  }

  /**
   * Directly entering the (visible) handle from outside the text column: no
   * editor mousemove fires on the way, so resolve the block from the mouse
   * height here and keep the handle shown.
   */
  private onHandleEnter = (event: MouseEvent) => {
    this.cancelHide()
    if (this.dragged || this.hoveredPos !== null) return
    const column = this.contentColumnBounds()
    const block = blockAtCoords(this.editor, {
      left: column.left + 4,
      top: event.clientY,
    })
    if (block) this.positionHandle(block.pos, block.dom)
  }

  private onEditorLeave = () => {
    if (this.dragged) return
    this.scheduleHide()
  }

  private onDragStart = (event: DragEvent) => {
    if (!event.dataTransfer) return
    // The hover bookkeeping may have lost the block (a stray mousemove into a
    // gap can fire the hide timer while the handle is still on screen);
    // fall back to resolving the block from the handle's own position.
    let blockPos = this.hoveredPos
    if (blockPos === null) {
      const handleRect = this.handle.getBoundingClientRect()
      const column = this.contentColumnBounds()
      const block = blockAtCoords(this.editor, {
        left: column.left + 4,
        top: handleRect.top + handleRect.height / 2,
      })
      if (!block) return
      blockPos = block.pos
    }
    const state = this.editor.state
    const node = state.doc.nodeAt(blockPos)
    if (!node || node.type.name === 'choiceJoin' || (this.scoped && node.type.name === 'sceneHeading')) return
    let dragPos = blockPos
    let dragEnd = blockPos + node.nodeSize
    const structure = interactiveStructure(state.doc)
    const option = node.type.name === 'choiceOption'
      ? structure.options.get(node.attrs.blockId as BlockId)
      : undefined
    if (node.type.name === 'choiceOption' && !option) return
    if (option) {
      const boundary = structure.rows[option.end]
      dragEnd = boundary?.pos ?? dragPos + node.nodeSize
    }
    if (node.type.name === 'choiceGroup') {
      const group = structure.groups.get(node.attrs.blockId as BlockId)
      if (!group) return
      const join = structure.rows[group.join]!
      dragEnd = join.pos + join.node.nodeSize
    }
    const { selection } = state
    if (!option && !selection.empty && selection.$from.depth >= 1 && selection.$to.depth >= 1) {
      const selectedStart = selection.$from.before(1)
      const selectedBlockEnd = selection.$to.before(1)
      const selectedLast = state.doc.nodeAt(selectedBlockEnd)
      const selectedEnd = selectedBlockEnd + (selectedLast?.nodeSize ?? 0)
      if (
        (!this.scoped || selectedStart > 0) &&
        selectedStart !== selectedBlockEnd &&
        blockPos >= selectedStart &&
        dragEnd <= selectedEnd
      ) {
        dragPos = selectedStart
        dragEnd = selectedEnd
      }
    }
    const doms: HTMLElement[] = []
    for (let pos = dragPos; pos < dragEnd;) {
      const blockNode = state.doc.nodeAt(pos)
      const dom = this.editor.nodeDOM(pos)
      if (!blockNode || !(dom instanceof HTMLElement)) return
      doms.push(dom)
      pos += blockNode.nodeSize
    }
    this.cancelHide()
    this.dragged = {
      pos: dragPos,
      end: dragEnd,
      doms,
      ...(option ? { optionId: option.blockId } : {}),
    }

    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', 'dl-block-drag')

    // Overlays avoid foreign attribute changes that ProseMirror would treat
    // as external edits to the source blocks.
    if (!this.container) return
    const containerRect = this.container.getBoundingClientRect()
    for (const dom of doms) {
      const shade = document.createElement('div')
      applyChromeStyle(shade, 'dl-block-drag-shade', getScriptComponents().blockDrag?.shade)
      shade.setAttribute('data-testid', 'dl-block-drag-shade')
      const rect = dom.getBoundingClientRect()
      shade.style.top = `${rect.top - containerRect.top}px`
      shade.style.left = `${rect.left - containerRect.left}px`
      shade.style.width = `${rect.width}px`
      shade.style.height = `${rect.height}px`
      this.container.appendChild(shade)
      this.shades.push(shade)
    }
    // Hide the handle visually, but NOT via hideHandle(): removing
    // data-visible flips pointer-events to none, and Chromium cancels a
    // native drag whose source element becomes non-hit-testable mid-dragstart.
    this.handle.style.opacity = '0'

    // Ghost image: clone the block DOM into a blurred white card floating
    // with the cursor (laper style), with any registered overrides applied
    // (read live, so late registration takes effect on the next drag).
    // `setDragImage` throws on synthetic drag events (tests), so it stays
    // optional.
    const ghost = createGhostElement(doms, getScriptComponents().blockDrag?.ghost)
    document.body.appendChild(ghost)
    this.ghost = ghost
    try {
      event.dataTransfer.setDragImage(ghost, 12, 12)
    } catch {
      // Synthetic DragEvents (and some older engines) forbid setDragImage.
    }
  }

  /** Current drop target: a document position between two top-level blocks. */
  private dropTargetAt(coords: { left: number; top: number }): {
    dropPos: number
    lineTop: number
    lineLeft: number
    lineWidth: number
  } | null {
    if (this.dragged?.optionId) return this.choiceOptionDropTargetAt(coords)
    const block = blockAtCoords(this.editor, coords)
    if (!block) return null
    const node = this.editor.state.doc.nodeAt(block.pos)
    if (!node) return null
    const rect = block.dom.getBoundingClientRect()
    const after = coords.top > rect.top + rect.height / 2
    const dropPos = after ? block.pos + node.nodeSize : block.pos
    if (!this.container || (this.scoped && dropPos === 0)) return null
    const containerRect = this.container.getBoundingClientRect()
    return {
      dropPos,
      lineTop: (after ? rect.bottom : rect.top) - containerRect.top - 1,
      lineLeft: rect.left - containerRect.left,
      lineWidth: rect.width,
    }
  }

  /**
   * An option owns every block up to the next sibling option or the join.
   * Its drop targets are therefore sibling boundaries inside the same group,
   * never arbitrary block boundaries that would split its branch body.
   */
  private choiceOptionDropTargetAt(coords: { left: number; top: number }): {
    dropPos: number
    lineTop: number
    lineLeft: number
    lineWidth: number
  } | null {
    const optionId = this.dragged?.optionId
    if (!optionId) return null
    const structure = interactiveStructure(this.editor.state.doc)
    const draggedOption = structure.options.get(optionId)
    const group = draggedOption && structure.groups.get(draggedOption.groupId)
    if (!draggedOption || !group) return null
    const block = blockAtCoords(this.editor, coords)
    if (!block) return null
    const hoveredIndex = structure.rows.findIndex((row) => row.pos === block.pos)
    if (hoveredIndex < group.start || hoveredIndex > group.join) return null
    const hoveredOption = group.options.find(
      (option) => option.start <= hoveredIndex && hoveredIndex < option.end,
    )
    let targetIndex: number
    if (hoveredOption) {
      const rect = block.dom.getBoundingClientRect()
      targetIndex = coords.top > rect.top + rect.height / 2
        ? hoveredOption.end
        : hoveredOption.start
    } else if (hoveredIndex === group.join) {
      targetIndex = group.join
    } else {
      targetIndex = group.options[0]?.start ?? group.join
    }
    if (targetIndex >= draggedOption.start && targetIndex < draggedOption.end) return null
    const target = structure.rows[targetIndex]
    const targetDom = target && this.editor.nodeDOM(target.pos)
    if (!target || !(targetDom instanceof HTMLElement) || !this.container) return null
    const rect = targetDom.getBoundingClientRect()
    const containerRect = this.container.getBoundingClientRect()
    return {
      dropPos: target.pos,
      lineTop: rect.top - containerRect.top - 1,
      lineLeft: rect.left - containerRect.left,
      lineWidth: rect.width,
    }
  }

  private showDropLine(target: {
    lineTop: number
    lineLeft: number
    lineWidth: number
  }) {
    applyChromeStyle(
      this.dropLine,
      'dl-block-drop-line',
      getScriptComponents().blockDrag?.dropLine,
    )
    this.dropLine.style.top = `${target.lineTop}px`
    this.dropLine.style.left = `${target.lineLeft}px`
    this.dropLine.style.width = `${target.lineWidth}px`
    this.dropLine.hidden = false
  }

  private onDragOver = (event: DragEvent) => {
    if (!this.dragged || !event.dataTransfer) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const target = this.dropTargetAt({
      left: event.clientX,
      top: event.clientY,
    })
    if (!target) {
      this.dropLine.hidden = true
      return
    }
    // Dropping back into the dragged range is a no-op; no line.
    const { pos, end } = this.dragged
    if (target.dropPos > pos && target.dropPos <= end) {
      this.dropLine.hidden = true
      return
    }
    this.showDropLine(target)
  }

  private onDragLeave = (event: DragEvent) => {
    if (!this.dragged) return
    // `relatedTarget` outside the editor means the drag really left.
    if (event.relatedTarget instanceof Node && this.editor.dom.contains(event.relatedTarget)) {
      return
    }
    this.dropLine.hidden = true
  }

  private onDrop = (event: DragEvent) => {
    if (!this.dragged) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const target = this.dropTargetAt({
      left: event.clientX,
      top: event.clientY,
    })
    const dragged = this.dragged
    this.cleanupDrag()
    if (!target) return
    const tr = moveBlocksTransaction(this.editor.state, dragged.pos, dragged.end, target.dropPos)
    if (tr) this.editor.dispatch(tr.scrollIntoView())
  }

  private onDragEnd = () => {
    this.cleanupDrag()
  }

  private cleanupDrag() {
    this.dragged = null
    this.dropLine.hidden = true
    for (const shade of this.shades) shade.remove()
    this.shades.length = 0
    this.handle.style.opacity = ''
    this.hideHandle()
    if (this.ghost) {
      this.ghost.remove()
      this.ghost = null
    }
  }

  update(_view: EditorView, prevState: EditorState) {
    // React may re-parent the editor DOM around mount; re-attach if so.
    this.ensureAttached()
    // A document change re-renders blocks; the hovered position may no longer
    // match the DOM. Hide and let the next mousemove re-position.
    if (!this.dragged && this.editor.state.doc !== prevState.doc) this.hideHandle()
  }

  destroy() {
    if (this.attachPoll !== null) cancelAnimationFrame(this.attachPoll)
    this.cancelHide()
    this.cleanupDrag()
    this.hoverScope?.removeEventListener('mousemove', this.onMouseMove)
    this.hoverScope?.removeEventListener('mouseleave', this.onEditorLeave)
    this.editor.dom.removeEventListener('dragover', this.onDragOver)
    this.editor.dom.removeEventListener('dragleave', this.onDragLeave)
    this.editor.dom.removeEventListener('drop', this.onDrop, true)
    this.editor.dom.removeEventListener(BLOCK_FORMAT_MENU_STATE_EVENT, this.onFormatMenuState)
    this.typeHandle.remove()
    this.handle.remove()
    this.dropLine.remove()
  }
}

export const BlockDragHandleExtension = Extension.create({
  name: 'blockDragHandle',
  addOptions() {
    return { scoped: false }
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: blockDragHandlePluginKey,
        state: {
          init: (): BlockFormatMenuState => ({ activePos: null }),
          apply(transaction, previous) {
            const next = transaction.getMeta(blockDragHandlePluginKey) as
              | BlockFormatMenuState
              | undefined
            if (next) return next
            if (previous.activePos === null) return previous
            const activePos = transaction.mapping.map(previous.activePos)
            return {
              activePos: transaction.doc.nodeAt(activePos) ? activePos : null,
            }
          },
        },
        props: {
          decorations(state) {
            const activePos = blockDragHandlePluginKey.getState(state)?.activePos
            if (activePos === null || activePos === undefined) return null
            const node = state.doc.nodeAt(activePos)
            if (!node) return null
            return DecorationSet.create(state.doc, [
              Decoration.node(activePos, activePos + node.nodeSize, {
                class: 'dl-block-menu-active',
              }),
            ])
          },
        },
        view: (view) => new BlockDragHandleView(view, this.options.scoped),
      }),
    ]
  },
})
