import type { Editor } from '@tiptap/core'
import type { Transaction } from '@tiptap/pm/state'
import { createId } from '@dreamloom/screenplay-core'
import type {
  CharacterId,
  EntityDictionary,
  IntExt,
  LocationId,
} from '@dreamloom/screenplay-core'
import { shortIntExt } from '../../editor/format.js'

export type HeadingLocationRef = { id: LocationId } | { name: string }

/**
 * Apply structured scene-heading fields to the block at `pos`: write the
 * fields into the node attrs, rebuild the inline text in rendered form
 * (`内. 旧货码头仓库 - 夜`), and upsert a new location into the external
 * dictionary when a fresh name is supplied. The dictionary write happens
 * before the document mutation so a throwing upsert never leaves a dangling
 * reference.
 */
export function applySceneHeadingFields(
  editor: Editor,
  pos: number,
  fields: { intExt: IntExt; location: HeadingLocationRef; timeOfDay: string },
  dictionary: EntityDictionary,
): void {
  let locationId: LocationId | null
  let locationName: string
  if ('name' in fields.location) {
    locationId = createId('location') as LocationId
    dictionary.upsertLocation({ id: locationId, name: fields.location.name, createdAt: Date.now() })
    locationName = fields.location.name
  } else {
    locationId = fields.location.id
    locationName = dictionary.getLocation(locationId)?.name ?? ''
  }
  const text = `${shortIntExt(fields.intExt)}. ${locationName} - ${fields.timeOfDay}`

  editor.commands.command(({ tr, dispatch }) => {
    const node = tr.doc.nodeAt(pos)
    if (!node) return false
    tr.setNodeMarkup(pos, undefined, {
      ...node.attrs,
      intExt: fields.intExt,
      locationId,
      timeOfDay: fields.timeOfDay,
    })
    setNodeText(tr, pos, text)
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
    dictionary.upsertCharacter({ id: characterId, name: character.name, createdAt: Date.now() })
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
