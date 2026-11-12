import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { SelectionRect, SelectionSnapshot } from '../components/SelectionActionBar.js'

/**
 * Selection events for the action bar. The extension publishes the current
 * snapshot as a DOM event on the editor element (the same shell-out used by the
 * block drag handle's format menu), and the React host in
 * `components/SelectionActionBar.tsx` renders the bar from it.
 */
export const SELECTION_CHANGE_EVENT = 'dl-selection-change'

export type SelectionChangeDetail = { selection: SelectionSnapshot | null }

export const selectionActionsPluginKey = new PluginKey('dlSelectionActions')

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
 * Snapshot of the current text selection, or null when there is nothing to act
 * on: a bare cursor, a selection that is not inside a textblock (a block node
 * selection), or a block without a `blockId`.
 *
 * `crossBlock` marks a selection running into a later block. A selection whose
 * lower end sits exactly on a block boundary ("select all" starts at the
 * document edge) resolves forward into the following block instead of yielding
 * nothing.
 */
export function readSelection(view: EditorView): SelectionSnapshot | null {
  const { state } = view
  const { selection } = state
  if (selection.empty) return null
  const start =
    textblockAt(state, selection.from) ??
    (selection.from < state.doc.content.size ? textblockAt(state, selection.from + 1) : null)
  const end = textblockAt(state, selection.to - 1)
  if (!start || !end) return null
  const blockId = start.node.attrs['blockId']
  if (typeof blockId !== 'string' || blockId === '') return null

  const crossBlock = start.pos !== end.pos
  const textLength = blockTextLength(start.node)
  const from = blockCharOffset(start.node, start.pos, selection.from)
  // A selection reaching into a later block covers the first block to its end;
  // `text` still carries everything the user selected.
  const to = crossBlock ? textLength : blockCharOffset(start.node, start.pos, selection.to)
  return {
    blockId,
    blockType: start.node.type.name,
    from,
    to,
    text: state.doc.textBetween(selection.from, selection.to, '\n'),
    rect: selectionRect(view, selection.from, selection.to),
    wholeBlock: !crossBlock && from === 0 && textLength > 0 && to === textLength,
    crossBlock,
  }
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
    a.rect.left === b.rect.left &&
    a.rect.top === b.rect.top
  )
}

/**
 * Publishes the selection snapshot on every transaction that changes the
 * selection (or the text under it) and on teardown.
 */
export const SelectionActionsExtension = Extension.create({
  name: 'dlSelectionActions',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: selectionActionsPluginKey,
        view: (view) => {
          let published: SelectionSnapshot | null = null
          const publish = (next: SelectionSnapshot | null) => {
            if (sameSelection(published, next)) return
            published = next
            view.dom.dispatchEvent(
              new CustomEvent<SelectionChangeDetail>(SELECTION_CHANGE_EVENT, {
                detail: { selection: next },
              }),
            )
          }
          return {
            update: (currentView) => publish(readSelection(currentView)),
            destroy: () => publish(null),
          }
        },
      }),
    ]
  },
})
