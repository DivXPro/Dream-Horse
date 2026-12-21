import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { subscribeScriptLabels, tEditor } from '../i18n/index.js'

/**
 * Empty-block placeholders for the free-text prose blocks (action, dialogue,
 * parenthetical, subtitle, note). A block with no content gets a node
 * decoration carrying `data-placeholder`; CSS renders it as gray hint text
 * via `::before`, so the document itself stays empty (no real text is ever
 * inserted). The parenthetical merges the hint into its bracket
 * pseudo-elements (CSS), so the brackets hug the placeholder. Structured
 * blocks have their own segment placeholders and are not covered here.
 *
 * The hint text is read lazily inside the `decorations` prop (per decoration
 * pass), and the plugin subscribes to the label registry to dispatch a
 * meta-only refresh transaction on language switches — the CSS-driven
 * `::before` text would otherwise stay stale until the next real edit.
 */

/** Placeholder block types (also the label keys under `placeholder.*`). */
const PLACEHOLDER_BLOCK_TYPES = ['action', 'dialogue', 'parenthetical', 'subtitle', 'note']

function blockPlaceholderText(nodeType: string): string | undefined {
  if (!PLACEHOLDER_BLOCK_TYPES.includes(nodeType)) return undefined
  return tEditor(`placeholder.${nodeType}` as 'placeholder.action')
}

export const blockPlaceholderPluginKey = new PluginKey('blockPlaceholder')

export const BlockPlaceholderExtension = Extension.create({
  name: 'blockPlaceholder',
  addOptions() {
    return { interactive: false }
  },
  addProseMirrorPlugins() {
    const { interactive } = this.options
    return [
      new Plugin({
        key: blockPlaceholderPluginKey,
        view: (editorView: EditorView) => {
          const unsubscribe = subscribeScriptLabels(() => {
            if (editorView.isDestroyed) return
            editorView.dispatch(
              editorView.state.tr.setMeta(blockPlaceholderPluginKey, { languageChanged: true }),
            )
          })
          return { destroy: unsubscribe }
        },
        props: {
          decorations(state) {
            const { selection } = state
            if (!selection.empty || selection.$from.depth !== 1) return null
            const node = selection.$from.parent
            const text = interactive && node.type.name === 'action'
              ? tEditor('interaction.actionHint')
              : blockPlaceholderText(node.type.name)
            if (!text || node.content.size > 0) return null
            const offset = selection.$from.before(1)
            return DecorationSet.create(state.doc, [
              Decoration.node(offset, offset + node.nodeSize, {
                class: 'dl-block-empty',
                'data-placeholder': text,
                // The flow-root wrapper has no block-type attribute of its
                // own; CSS needs it to style the placeholder without a
                // descendant-dependent `:has()` selector.
                'data-empty-block-type': node.type.name,
              }),
            ])
          },
        },
      }),
    ]
  },
})
