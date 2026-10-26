import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

const STRUCTURED_CARET_BLOCKS = new Set(['sceneHeading', 'characterCue'])

function textCaret(): HTMLElement {
  const caret = document.createElement('span')
  caret.className = 'dl-text-caret'
  caret.contentEditable = 'false'
  return caret
}

export const EditorCaretExtension = Extension.create({
  name: 'editorCaret',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('editorCaret'),
        props: {
          decorations(state) {
            const { selection } = state
            if (!selection.empty || selection.$from.depth !== 1) return null
            const node = selection.$from.parent
            const from = selection.$from.before(1)
            const structured =
              STRUCTURED_CARET_BLOCKS.has(node.type.name) ||
              (node.type.name === 'transition' &&
                (node.attrs.kind !== null || node.content.size === 0))
            if (structured) {
              return DecorationSet.create(state.doc, [
                Decoration.node(from, from + node.nodeSize, {
                  class: 'dl-structured-block-caret',
                }),
              ])
            }
            return DecorationSet.create(state.doc, [
              Decoration.widget(selection.from, textCaret, {
                side: -1,
                key: `dl-text-caret-${selection.from}`,
              }),
            ])
          },
        },
      }),
    ]
  },
})
