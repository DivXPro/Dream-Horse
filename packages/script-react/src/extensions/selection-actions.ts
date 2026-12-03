import { Extension } from '@tiptap/core'
import type { Editor } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { EditorView } from '@tiptap/pm/view'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { SelectionAnchor, SelectionRect, SelectionSnapshot } from '../components/SelectionActionBar.js'

/**
 * Selection events for the action bar. The extension publishes the current
 * snapshot as a DOM event on the editor element (the same shell-out used by the
 * block drag handle's format menu), and the React host in
 * `components/SelectionActionBar.tsx` renders the bar from it.
 */
export const SELECTION_CHANGE_EVENT = 'dl-selection-change'

export type SelectionChangeDetail = { selection: SelectionSnapshot | null }

type SelectionActionsState = { focused: boolean }

export const selectionActionsPluginKey = new PluginKey<SelectionActionsState>(
  'dlSelectionActions',
)

/** How many blocks a cross-block selection reports (matches the server schema). */
export const MAX_SELECTION_ANCHORS = 8

type BlockRange = { node: ProseMirrorNode; pos: number }

/** Innermost textblock containing document position `pos`, if any. */
function textblockAt(state: EditorState, pos: number): BlockRange | null {
  const doc = state.doc
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)))
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth)
    if (node.isTextblock) return { node, pos: $pos.before(depth) }
  }
  return null
}

/**
 * Characters of plain text in the block. Inline atoms (character/prop
 * mentions) hold a document position but contribute no character, matching
 * script-core's `getNodeText` and the diff decorations.
 */
function blockTextLength(node: ProseMirrorNode): number {
  let length = 0
  node.forEach((child) => {
    if (child.isText) length += child.text?.length ?? 0
  })
  return length
}

/**
 * Character offset of document position `pos` inside the block's plain text.
 * Document offsets cannot be subtracted directly: each inline atom advances
 * the document position without advancing the character offset.
 */
function blockCharOffset(node: ProseMirrorNode, blockPos: number, pos: number): number {
  let offset = 0
  let childPos = blockPos + 1
  for (let index = 0; index < node.childCount; index += 1) {
    const child = node.child(index)
    if (child.isText) {
      const length = child.text?.length ?? 0
      if (pos <= childPos + length) return offset + Math.max(0, pos - childPos)
      offset += length
      childPos += length
    } else {
      if (pos <= childPos) return offset
      childPos += child.nodeSize
    }
  }
  return offset
}

function selectionRect(view: EditorView, from: number, to: number): SelectionRect {
  const none: SelectionRect = { left: 0, top: 0, width: 0, height: 0 }
  try {
    const start = view.coordsAtPos(from)
    const end = view.coordsAtPos(to)
    const rect = {
      left: Math.min(start.left, end.left),
      top: Math.min(start.top, end.top),
      width: Math.abs(end.left - start.left),
      height: Math.max(start.bottom, end.bottom) - Math.min(start.top, end.top),
    }
    // Layout-less environments (jsdom) cannot measure: a non-finite number is
    // no position at all, so the bar falls back to the default offset.
    const values = [rect.left, rect.top, rect.width, rect.height]
    return values.every((value) => Number.isFinite(value)) ? rect : none
  } catch {
    return none
  }
}

/**
 * Viewport rect of the current selection, without rebuilding the full
 * snapshot. The floating bar calls this on scroll/resize so it can follow the
 * text without re-publishing selection context to the rest of the app.
 */
export function measureSelectionRect(view: EditorView): SelectionRect | null {
  const { selection } = view.state
  if (selection.empty) return null
  return selectionRect(view, selection.from, selection.to)
}

/**
 * Snapshot of the current text selection, or null when there is nothing to act
 * on: a bare cursor, a selection outside any textblock, a block without a
 * `blockId`, or a range covering no characters of the target block.
 *
 * `crossBlock` marks a selection running into a later block. A lower end that
 * sits exactly on a block boundary ("select all" starts at the document edge,
 * a whole-block node selection starts on the block's token) resolves into the
 * block after the boundary, so `blockId` is always the block that holds the
 * first selected character and `from < to` always holds.
 *
 * A whole-block `NodeSelection` is not rejected: it resolves to that block and
 * reads as `wholeBlock` (offsets `0 … textLength`, the block's text).
 */
export function readSelection(view: EditorView, maxAnchors = MAX_SELECTION_ANCHORS): SelectionSnapshot | null {
  const { state } = view
  const { selection } = state
  if (selection.empty) return null
  const end = textblockAt(state, selection.to - 1)
  if (!end) return null
  let start =
    textblockAt(state, selection.from) ??
    (selection.from < state.doc.content.size ? textblockAt(state, selection.from + 1) : null)
  if (!start) return null

  // A drag that starts exactly at a block's text end (or runs through an empty
  // block) selects none of that block's characters: walk forward to the block
  // the first selected character belongs to. Otherwise the snapshot would name
  // a block nothing was selected in, with `from === to` and a `text` leading
  // with the block separator — a replacement target Task 18 cannot trust.
  let textFrom = selection.from
  while (
    start.pos !== end.pos &&
    blockCharOffset(start.node, start.pos, selection.from) >= blockTextLength(start.node)
  ) {
    const following = textblockAt(state, start.pos + start.node.nodeSize + 1)
    if (!following || following.pos > end.pos) return null
    start = following
    textFrom = start.pos + 1
  }

  const blockId = start.node.attrs['blockId']
  if (typeof blockId !== 'string' || blockId === '') return null

  const crossBlock = start.pos !== end.pos
  const textLength = blockTextLength(start.node)
  const from = blockCharOffset(start.node, start.pos, selection.from)
  // A selection reaching into a later block covers the first block to its end;
  // `text` still carries everything the user selected.
  const to = crossBlock ? textLength : blockCharOffset(start.node, start.pos, selection.to)
  // No character of the target block is selected (an inline atom's node
  // selection, the separator between two blocks): nothing to act on.
  if (from === to) return null
  return {
    blockId,
    blockType: start.node.type.name,
    from,
    to,
    text: state.doc.textBetween(textFrom, selection.to, '\n'),
    rect: selectionRect(view, selection.from, selection.to),
    wholeBlock: !crossBlock && from === 0 && textLength > 0 && to === textLength,
    crossBlock,
    anchors: collectAnchors(state, start, end, { blockId, from, to }, selection.to, maxAnchors),
  }
}

/**
 * One anchor per covered block, in document order. The first block keeps the
 * reported `from`/`to`; middle blocks are fully covered; the last block ends at
 * the selection's end. Capped at `MAX_SELECTION_ANCHORS` — an agent that
 * receives the first N blocks of a huge selection can still resolve the rest by
 * reading the script, whereas an anchor that silently points at no block helps
 * nobody.
 */
function collectAnchors(
  state: EditorState,
  start: BlockRange,
  end: BlockRange,
  first: { blockId: string; from: number; to: number },
  selectionTo: number,
  maxAnchors: number,
): SelectionAnchor[] {
  const anchors: SelectionAnchor[] = [first]
  let current: BlockRange = start
  while (anchors.length < maxAnchors && current.pos !== end.pos) {
    const following = textblockAt(state, current.pos + current.node.nodeSize + 1)
    if (!following || following.pos > end.pos) break
    const blockId = following.node.attrs['blockId']
    if (typeof blockId === 'string' && blockId !== '') {
      const isLast = following.pos === end.pos
      anchors.push({
        blockId,
        from: 0,
        to: isLast ? blockCharOffset(following.node, following.pos, selectionTo) : blockTextLength(following.node),
      })
    }
    current = following
  }
  return anchors
}

/** A stored selection: `[from, to)` character offsets of a block's plain text. */
export type BlockRangeTarget = { blockId: string; from: number; to: number }

/** Innermost textblock carrying `blockId`, with its document position. */
function blockById(state: EditorState, blockId: string): BlockRange | null {
  let found: BlockRange | null = null
  state.doc.descendants((node, pos) => {
    if (found) return false
    if (node.isTextblock && node.attrs['blockId'] === blockId) {
      found = { node, pos }
      return false
    }
    return true
  })
  return found
}

/**
 * Document position of character offset `offset` in the block's plain text:
 * the inverse of `blockCharOffset`. Text runs advance both counters, inline
 * atoms advance the position only, so an offset next to an atom resolves to the
 * position before it — the atom joins the range without holding a character.
 */
function blockPosAtOffset(node: ProseMirrorNode, blockPos: number, offset: number): number {
  let characters = 0
  let childPos = blockPos + 1
  for (let index = 0; index < node.childCount; index += 1) {
    const child = node.child(index)
    if (child.isText) {
      const length = child.text?.length ?? 0
      if (offset <= characters + length) return childPos + (offset - characters)
      characters += length
      childPos += length
    } else {
      if (offset <= characters) return childPos
      childPos += child.nodeSize
    }
  }
  return childPos
}

/**
 * Select the span these stored targets describe and scroll it into view: from
 * the first target's `from` to the last target's `to`. A cross-block selection
 * arrives as one anchor per covered block, but the editor holds one selection
 * anyway — the middle anchors only have to fall inside the span, so only the
 * two ends need mapping back to document positions.
 *
 * Returns false when either end's block is gone or either end no longer fits
 * the block's current text. A stale target is rejected outright, never
 * clamped: selecting a neighbouring range would put text the card never showed
 * under the user's selection. The document itself is untouched — only the
 * selection moves.
 */
export function selectBlockRanges(editor: Editor, targets: readonly BlockRangeTarget[]): boolean {
  const first = targets[0]
  const last = targets[targets.length - 1]
  if (!first || !last) return false
  const { state } = editor
  const firstBlock = blockById(state, first.blockId)
  if (!firstBlock) return false
  if (first.from < 0 || first.from > first.to || first.to > blockTextLength(firstBlock.node)) {
    return false
  }
  const lastBlock = blockById(state, last.blockId)
  if (!lastBlock) return false
  if (last.from < 0 || last.from > last.to || last.to > blockTextLength(lastBlock.node)) {
    return false
  }
  const from = blockPosAtOffset(firstBlock.node, firstBlock.pos, first.from)
  const to = blockPosAtOffset(lastBlock.node, lastBlock.pos, last.to)
  const transaction = state.tr.setSelection(TextSelection.create(state.doc, from, to))
  editor.view.dispatch(transaction.scrollIntoView())
  editor.view.focus()
  return true
}

/** Select one block range — `selectBlockRanges` with a single target. */
export function selectBlockRange(editor: Editor, target: BlockRangeTarget): boolean {
  return selectBlockRanges(editor, [target])
}

function sameSelection(a: SelectionSnapshot | null, b: SelectionSnapshot | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    a.blockId === b.blockId &&
    a.blockType === b.blockType &&
    a.from === b.from &&
    a.to === b.to &&
    a.text === b.text &&
    a.wholeBlock === b.wholeBlock &&
    a.crossBlock === b.crossBlock &&
    a.anchors.length === b.anchors.length &&
    a.anchors.every(
      (anchor, index) =>
        anchor.blockId === b.anchors[index]!.blockId &&
        anchor.from === b.anchors[index]!.from &&
        anchor.to === b.anchors[index]!.to,
    ) &&
    a.rect.left === b.rect.left &&
    a.rect.top === b.rect.top
  )
}

/**
 * Publishes the selection snapshot on every transaction that changes the
 * selection (or the text under it) and on teardown.
 *
 * Pointer selections are held back until mouseup: ProseMirror emits a
 * transaction for every dragged-over position, and publishing those would make
 * the bar chase the pointer instead of appearing over the finished selection.
 * Keyboard and programmatic selections never see a mousedown, so they continue
 * to publish immediately.
 */
export const SelectionActionsExtension = Extension.create({
  name: 'dlSelectionActions',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: selectionActionsPluginKey,
        state: {
          init: () => ({ focused: true }),
          apply: (transaction, value) => {
            const meta = transaction.getMeta(selectionActionsPluginKey) as
              | SelectionActionsState
              | undefined
            return meta ?? value
          },
        },
        props: {
          decorations(state) {
            if (selectionActionsPluginKey.getState(state)?.focused !== false) return null
            const { from, to } = state.selection
            if (from === to) return null
            return DecorationSet.create(state.doc, [
              Decoration.inline(from, to, { class: 'dl-selection-persisted' }),
            ])
          },
        },
        view: (view) => {
          let published: SelectionSnapshot | null = null
          let pointerSelecting = false
          const publish = (next: SelectionSnapshot | null) => {
            if (sameSelection(published, next)) return
            published = next
            view.dom.dispatchEvent(
              new CustomEvent<SelectionChangeDetail>(SELECTION_CHANGE_EVENT, {
                detail: { selection: next },
              }),
            )
          }
          const onMouseDown = (event: MouseEvent) => {
            if (event.button !== 0) return
            pointerSelecting = true
            publish(null)
          }
          const onMouseUp = () => {
            if (!pointerSelecting) return
            pointerSelecting = false
            publish(readSelection(view))
          }
          const setFocused = (focused: boolean) => {
            if (selectionActionsPluginKey.getState(view.state)?.focused === focused) return
            view.dispatch(view.state.tr.setMeta(selectionActionsPluginKey, { focused }))
          }
          const onFocus = () => setFocused(true)
          const onBlur = () => setFocused(false)
          view.dom.addEventListener('mousedown', onMouseDown)
          view.dom.addEventListener('focus', onFocus)
          view.dom.addEventListener('blur', onBlur)
          window.addEventListener('mouseup', onMouseUp)
          return {
            update: (currentView) => {
              if (pointerSelecting) return
              publish(readSelection(currentView))
            },
            destroy: () => {
              view.dom.removeEventListener('mousedown', onMouseDown)
              view.dom.removeEventListener('focus', onFocus)
              view.dom.removeEventListener('blur', onBlur)
              window.removeEventListener('mouseup', onMouseUp)
              publish(null)
            },
          }
        },
      }),
    ]
  },
})
