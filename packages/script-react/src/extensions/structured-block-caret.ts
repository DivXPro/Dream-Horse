import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

const STRUCTURED_CARET_BLOCKS = new Set(['sceneHeading', 'characterCue'])

export const StructuredBlockCaretExtension = Extension.create({
  name: 'structuredBlockCaret',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('structuredBlockCaret'),
        props: {
          decorations(state) {
            const { selection } = state
            if (!selection.empty || selection.$from.depth !== 1) return null
            const node = selection.$from.parent
            const structured =
              STRUCTURED_CARET_BLOCKS.has(node.type.name) ||
              (node.type.name === 'transition' &&
                (node.attrs.kind !== null || node.content.size === 0))
            if (!structured) return null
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
