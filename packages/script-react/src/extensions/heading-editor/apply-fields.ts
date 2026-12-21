import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import { DEFAULT_CHARACTER_COLOR, createId } from '@dreamloom/script-core'
import type {
  CharacterId,
  EntityDictionary,
  IntExt,
  SetId,
} from '@dreamloom/script-core'
import { shortIntExt } from '../../editor/format.js'
import { CHARACTER_CUE_LINK_APPLY_META } from '../character-cue-link.js'

export const SCENE_HEADING_FIELDS_META = 'dreamloom/sceneHeadingFields:apply'

/**
 * A set reference: the current ID (null for an unlinked heading) and display
 * name (`{ id, name }`), or a fresh name typed by the user (`{ name }`).
 * The rebuilt heading keeps the supplied display name.
 * An empty `name` means the heading has no set yet: `setId` stays
 * null and nothing is upserted (I/O and time-of-day edits must still apply).
 */
export type HeadingSetRef = { id: SetId | null; name: string } | { name: string }

/**
 * Apply structured scene-heading fields to the block at `pos`: write the
 * fields into the node attrs, rebuild the inline text in rendered form
 * (`内. 旧货码头 - 夜`) using the supplied set display name, and upsert
 * a new set into the external dictionary when a fresh name is supplied.
 * The dictionary write happens before the document mutation so a throwing
 * upsert never leaves a dangling reference.
 */
export function applySceneHeadingFields(
  editor: Editor,
  pos: number,
  fields: { intExt: IntExt; set: HeadingSetRef; timeOfDay: string },
  dictionary: EntityDictionary | undefined,
): void {
  let setId: SetId | null
  if ('id' in fields.set) {
    setId = fields.set.id
  } else if (fields.set.name === '') {
    setId = null
  } else {
    if (!dictionary) return
    setId = createId('set') as SetId
    dictionary.upsertSet({ id: setId, name: fields.set.name, createdAt: Date.now() })
  }
  const text = `${shortIntExt(fields.intExt)}. ${fields.set.name} - ${fields.timeOfDay}`

  editor.commands.command(({ tr, dispatch }) => {
    const node = tr.doc.nodeAt(pos)
    if (!node) return false
    tr.setNodeMarkup(pos, undefined, {
      ...node.attrs,
      intExt: fields.intExt,
      setId,
      timeOfDay: fields.timeOfDay,
    })
    setNodeText(tr, pos, text)
    tr.setMeta(SCENE_HEADING_FIELDS_META, true)
    return dispatch?.(tr) ?? true
  })
}

/**
 * Apply a character reference to the character-cue block at `pos`: write the
 * `characterId` attr, rebuild the inline text as the character name, and upsert
 * a new character into the dictionary when a fresh name is supplied.
 */
export function applyCharacterCueFields(
  editor: Editor,
  pos: number,
  character: { id: CharacterId } | { name: string },
  dictionary: EntityDictionary,
): void {
  let characterId: CharacterId | null
  let name: string
  if ('name' in character) {
    characterId = createId('character') as CharacterId
    dictionary.upsertCharacter({ id: characterId, name: character.name, color: DEFAULT_CHARACTER_COLOR, createdAt: Date.now() })
    name = character.name
  } else {
    characterId = character.id
    name = dictionary.getCharacter(characterId)?.name ?? ''
  }

  editor.commands.command(({ tr, dispatch }) => {
    const node = tr.doc.nodeAt(pos)
    if (!node) return false
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, characterId })
    setNodeText(tr, pos, name)
    // A picker apply is not a raw-text edit: never let the unlink plugin
    // treat the rewritten name as one.
    tr.setMeta(CHARACTER_CUE_LINK_APPLY_META, true)
    return dispatch?.(tr) ?? true
  })
}

/**
 * Replace the inline content of the block at `pos` with `text`. The inline
 * content starts at `pos + 1`; the empty-content case is handled by deleting
 * whatever is there (an empty text node cannot be inserted).
 */
function setNodeText(tr: Transaction, pos: number, text: string): void {
  const $pos = tr.doc.resolve(pos + 1)
  const start = $pos.start()
  const end = $pos.end()
  if (text) {
    tr.replaceWith(start, end, tr.doc.type.schema.text(text))
  } else if (end > start) {
    tr.delete(start, end)
  }
}
