import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { Transaction } from '@tiptap/pm/state'

/**
 * Local-only signal that a structured block (scene heading / character cue)
 * was just created and its pickers should auto-open. Carried as transaction
 * meta: meta never crosses the collab boundary, so a block inserted by a
 * remote peer never hijacks the local UI. The node view consumes the tag on
 * mount (dispatching a clear) so a re-render never restarts the sequence.
 */
export const autoEditBlockKey = new PluginKey<{ blockId: string | null }>('autoEditBlock')

export const autoEditBlockPlugin = new Plugin<{ blockId: string | null }>({
  key: autoEditBlockKey,
  state: {
    init: () => ({ blockId: null }),
    apply: (tr, value) => {
      const meta = tr.getMeta(autoEditBlockKey) as { blockId: string | null } | undefined
      return meta ?? value
    },
  },
})

/** Tag (or clear, with null) the auto-edit target on a dispatched transaction. */
export function tagAutoEditBlock(tr: Transaction, blockId: string | null): void {
  tr.setMeta(autoEditBlockKey, { blockId })
}
