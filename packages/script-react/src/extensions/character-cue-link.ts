import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { Transaction } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'
import { loroSyncPluginKey } from 'loro-prosemirror'

/**
 * Marks the transaction that clears a cue's `characterId`. The unlink plugin
 * ignores transactions carrying it, so applying the unlink cannot recurse.
 * Also set by the character picker: picking a character must never unlink.
 */
export const CHARACTER_CUE_LINK_APPLY_META = 'dreamloom/characterCueLink:apply'

const characterCueLinkPluginKey = new PluginKey('characterCueLink')

type CueLinkSnapshot = {
  characterId: string | null
  text: string
}

/** Snapshot the raw text and character link of every cue, keyed by block id. */
function collectCueLinks(doc: PMNode): Map<string, CueLinkSnapshot> {
  const cues = new Map<string, CueLinkSnapshot>()
  doc.descendants((node) => {
    if (node.type.name !== 'characterCue') return true
    const blockId = node.attrs.blockId as string | null | undefined
    // Loose null check: an absent attr must not fall through as a shared key.
    if (blockId == null) return true
    cues.set(blockId, {
      characterId: node.attrs.characterId as string | null,
      text: node.textContent,
    })
    return true
  })
  return cues
}

/**
 * A linked cue displays the dictionary name; its stored raw text is transparent
 * and only exists as the caret's anchor. Typing into that transparent text used
 * to store invisible characters. Product decision: editing a linked cue's raw
 * text unlinks it, so the edited text becomes visible and the user can
 * re-associate it through the character picker.
 *
 * Only local content edits unlink. Picker applies carry
 * `CHARACTER_CUE_LINK_APPLY_META`, and remote/Loro-sync/undo transactions carry
 * `loroSyncPluginKey` meta — both are left alone.
 */
export const CharacterCueLinkExtension = Extension.create({
  name: 'characterCueLink',
  // Tiptap registers ProseMirror plugins in reverse extension order, so an
  // explicit higher priority is what puts this appendTransaction ahead of
  // LoroSyncPlugin's: Loro appends a `doc-changed` meta transaction for every
  // local edit, and if that transaction were already in the list this plugin
  // would exempt the very edit it must act on.
  priority: 101,
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: characterCueLinkPluginKey,
        appendTransaction: (transactions, oldState, newState): Transaction | null => {
          if (!transactions.some((tr) => tr.docChanged)) return null
          const exempt = transactions.some(
            (tr) =>
              tr.getMeta(CHARACTER_CUE_LINK_APPLY_META) !== undefined ||
              tr.getMeta(loroSyncPluginKey) !== undefined,
          )
          if (exempt) return null

          const previous = collectCueLinks(oldState.doc)
          const unlinkedAt: number[] = []
          newState.doc.descendants((node, pos) => {
            if (node.type.name !== 'characterCue') return true
            const blockId = node.attrs.blockId as string | null | undefined
            if (blockId == null) return true
            const before = previous.get(blockId)
            if (before === undefined || before.characterId === null) return true
            const characterId = node.attrs.characterId as string | null
            // Only an unchanged link whose text was edited is unlinked:
            // picking another character rewrites the id, and an unlinked cue
            // has no link to clear.
            if (characterId === null || characterId !== before.characterId) return true
            if (node.textContent === before.text) return true
            unlinkedAt.push(pos)
            return true
          })
          if (unlinkedAt.length === 0) return null

          const tr = newState.tr
          for (const pos of unlinkedAt) {
            const node = tr.doc.nodeAt(pos)
            if (!node || node.type.name !== 'characterCue') continue
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, characterId: null })
          }
          if (!tr.docChanged) return null
          tr.setMeta(CHARACTER_CUE_LINK_APPLY_META, true)
          return tr
        },
      }),
    ]
  },
})
