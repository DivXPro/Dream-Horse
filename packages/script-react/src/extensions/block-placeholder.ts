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
  action: '写点画面，按 Tab 可以切换格式',
  dialogue: '让角色说点什么，按 Tab 可以切换格式',
  parenthetical: '补一句语气，按 Tab 可以切换格式',
  subtitle: '写下屏幕上的字，按 Tab 可以切换格式',
  note: '留句创作备注，按 Tab 可以切换格式',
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
            const { selection } = state
            if (!selection.empty || selection.$from.depth !== 1) return null
            const node = selection.$from.parent
            const text = BLOCK_PLACEHOLDER_TEXT[node.type.name]
            if (!text || node.content.size > 0) return null
            const offset = selection.$from.before(1)
            return DecorationSet.create(state.doc, [
              Decoration.node(offset, offset + node.nodeSize, {
                class: 'dl-block-empty',
                'data-placeholder': text,
              }),
            ])
          },
        },
      }),
    ]
  },
})
