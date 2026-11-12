import { Extension } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/** A streamed replacement shown inline without touching the document. */
export type PreviewText = {
  /** Block the replacement will land in. */
  blockId: string
  /** Character offset of the block's plain text the preview sits at. */
  from: number
  /** Text streamed so far. */
  text: string
}

export const previewTextPluginKey = new PluginKey<DecorationSet>('dlPreviewText')

type PreviewTextMeta = { preview: PreviewText } | { clear: true }

type BlockRange = { node: ProseMirrorNode; pos: number }

/** The block node carrying `blockId`, or null when the document has none. */
function findBlock(doc: ProseMirrorNode, blockId: string): BlockRange | null {
  let found: BlockRange | null = null
  doc.descendants((node, pos) => {
    if (found) return false
    if (node.attrs['blockId'] === blockId) {
      found = { node, pos }
      return false
    }
    return true
  })
  return found
}

/**
 * Document position of character `offset` of the block's plain text.
 *
 * Offsets are characters, not document positions: inline atoms (character /
 * prop mentions) take one document position but contribute no character, the
 * same convention `readSelection` and the diff decorations use. An offset past
 * the block's text clamps to its content end instead of producing an invalid
 * position.
 */
function positionAtOffset(block: BlockRange, offset: number): number {
  let chars = 0
  let pos = block.pos + 1
  for (let index = 0; index < block.node.childCount; index += 1) {
    const child = block.node.child(index)
    if (!child.isText) {
      pos += child.nodeSize
      continue
    }
    const length = child.text?.length ?? 0
    if (offset <= chars + length) return pos + Math.max(0, offset - chars)
    chars += length
    pos += length
  }
  return block.pos + block.node.nodeSize - 1
}

function buildDecorations(doc: ProseMirrorNode, preview: PreviewText): DecorationSet {
  // An empty stream has nothing to show yet; a zero-width span would only add
  // a DOM node that shifts nothing.
  if (preview.text === '') return DecorationSet.empty
  const block = findBlock(doc, preview.blockId)
  // A block that left the document (episode switch, undo, agent rewrite) has
  // no anchor: drop the preview instead of throwing out of plugin state.
  if (!block) return DecorationSet.empty
  return DecorationSet.create(doc, [
    Decoration.widget(
      positionAtOffset(block, preview.from),
      () => {
        const span = document.createElement('span')
        span.className = 'dl-preview-text'
        span.textContent = preview.text
        return span
      },
      { side: 1 },
    ),
  ])
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    previewText: {
      /** Show (or extend) the streamed replacement inside `blockId`. */
      setPreviewText: (preview: PreviewText) => ReturnType
      /** Remove the preview; the document was never touched. */
      clearPreviewText: () => ReturnType
    }
  }
}

/**
 * Inline streaming preview for AI rewrites. The streamed text renders as a
 * `.dl-preview-text` widget inside the target block, so the user sees the
 * replacement land where it will be committed, while the document (and its
 * undo history) stays untouched until the rewrite is committed as one block
 * write. Widgets are decorations, never content.
 */
export const PreviewTextExtension = Extension.create({
  name: 'dlPreviewText',

  addCommands() {
    return {
      setPreviewText:
        (preview: PreviewText) =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(previewTextPluginKey, { preview } satisfies PreviewTextMeta)
          return true
        },
      clearPreviewText:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(previewTextPluginKey, { clear: true } satisfies PreviewTextMeta)
          return true
        },
    }
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: previewTextPluginKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, current) {
            const meta = tr.getMeta(previewTextPluginKey) as PreviewTextMeta | undefined
            if (meta) {
              return 'clear' in meta ? DecorationSet.empty : buildDecorations(tr.doc, meta.preview)
            }
            // Any other edit keeps the widget anchored to the text it marks.
            return tr.docChanged ? current.map(tr.mapping, tr.doc) : current
          },
        },
        props: {
          decorations(state: EditorState) {
            return previewTextPluginKey.getState(state) ?? null
          },
        },
      }),
    ]
  },
})
