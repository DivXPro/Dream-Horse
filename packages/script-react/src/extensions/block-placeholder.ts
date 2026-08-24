import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

/**
 * Empty-block placeholders for the free-text prose blocks (action, dialogue,
 * parenthetical, subtitle, note). A block with no content gets a node
 * decoration carrying `data-placeholder`; CSS renders it as gray hint text
 * via `::before`, so the document itself stays empty (no real text is ever
 * inserted). The parenthetical merges the hint into its bracket
 * pseudo-elements (CSS), so the brackets hug the placeholder. Structured
 * blocks have their own segment placeholders and are not covered here.
 */

export const BLOCK_PLACEHOLDER_TEXT: Record<string, string> = {
  action: '动作',
  dialogue: '台词',
  parenthetical: '括注',
  subtitle: '字幕',
  note: '旁注',
}

export const blockPlaceholderPluginKey = new PluginKey('blockPlaceholder')

export const BlockPlaceholderExtension = Extension.create({
  name: 'blockPlaceholder',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: blockPlaceholderPluginKey,
        props: {
          decorations(state) {
            const decorations: Decoration[] = []
            state.doc.forEach((node, offset) => {
              const text = BLOCK_PLACEHOLDER_TEXT[node.type.name]
              if (!text || node.content.size > 0) return
              decorations.push(
                Decoration.node(offset, offset + node.nodeSize, {
                  class: 'dl-block-empty',
                  'data-placeholder': text,
                }),
              )
            })
            return decorations.length > 0 ? DecorationSet.create(state.doc, decorations) : null
          },
        },
      }),
    ]
  },
})
