import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorState } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/**
 * The blocks whose visible text is a formatted overlay over invisible raw
 * text: scene headings, character cues, and kind-ed (or still blank)
 * transitions. Their raw text can wrap differently from the rendered segments
 * (a heading stores `内景` while the overlay shows `内`), so the caret must be
 * drawn from the formatted layer and not from the raw selection geometry.
 */
function isStructuredCaretBlock(node: PMNode): boolean {
  if (node.type.name === 'sceneHeading' || node.type.name === 'characterCue') return true
  return (
    node.type.name === 'transition' && (node.attrs.kind !== null || node.content.size === 0)
  )
}

const STRUCTURED_CARET_ACTIVE_CLASS = 'dl-structured-caret-active'

function structuredCaretAt(state: EditorState): boolean {
  const { selection } = state
  if (!selection.empty || selection.$from.depth !== 1) return false
  return isStructuredCaretBlock(selection.$from.parent)
}

/**
 * Marks the structured block that currently owns the caret. The node view
 * renders `StructuredBlockCaret` next to its formatted text; styles.css shows
 * it only on the marked block and hides the package virtual cursor there,
 * because that cursor is positioned from the raw selection rect.
 *
 * A caret only exists for an empty selection: a range selection has the
 * native DOM highlight instead. A legacy transition (kind null + raw text) is
 * a real text-editing surface, so it never takes the structured caret.
 */
export const StructuredCaretExtension = Extension.create({
  name: 'structuredCaret',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('structuredCaret'),
        view(view) {
          const sync = (current: EditorView) => {
            current.dom.classList.toggle(
              STRUCTURED_CARET_ACTIVE_CLASS,
              structuredCaretAt(current.state),
            )
          }
          sync(view)
          return {
            update: sync,
            destroy: () => view.dom.classList.remove(STRUCTURED_CARET_ACTIVE_CLASS),
          }
        },
        props: {
          decorations(state) {
            if (!structuredCaretAt(state)) return null
            const { selection } = state
            const node = selection.$from.parent
            const from = selection.$from.before(1)
            return DecorationSet.create(state.doc, [
              Decoration.node(from, from + node.nodeSize, {
                class: 'dl-structured-block-caret',
              }),
            ])
          },
        },
      }),
    ]
  },
})

/**
 * Zero-width caret rendered inline at the end of a structured block's
 * formatted layer. Being part of the inline flow places it at the visible end
 * of the last wrapped line, independent of the raw text's geometry.
 */
export function StructuredBlockCaret() {
  return <span className="dl-structured-caret" aria-hidden="true" />
}
