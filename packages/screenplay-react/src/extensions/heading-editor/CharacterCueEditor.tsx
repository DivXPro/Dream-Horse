import { useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { CharacterId, EntityDictionary } from '@dreamloom/screenplay-core'
import { applyCharacterCueFields } from './apply-fields.js'
import { EntityPickerInput } from './EntityPickerInput.js'
import type { EntityRef } from './EntityPickerInput.js'

type Props = {
  node: PMNode
  getPos: () => number | undefined
  editor: Editor
  dictionary: EntityDictionary
}

/**
 * Structured character-cue editor. Renders the character as a dictionary-backed
 * picker; any change applies it through `applyCharacterCueFields`.
 */
export function CharacterCueEditor({ node, getPos, editor, dictionary }: Props) {
  const characterId = node.attrs.characterId as CharacterId | null
  const initial: EntityRef | null = characterId
    ? { id: characterId }
    : node.textContent
      ? { name: node.textContent }
      : null
  const [character, setCharacter] = useState<EntityRef | null>(initial)

  const handleChange = (value: EntityRef | null) => {
    setCharacter(value)
    if (value === null) return
    const pos = getPos()
    if (pos === undefined) return
    // `EntityRef` erases the id brand; the value is a real dictionary id at
    // runtime, so re-branding here is safe.
    const ref: { id: CharacterId } | { name: string } =
      'name' in value ? { name: value.name } : { id: value.id as CharacterId }
    applyCharacterCueFields(editor, pos, ref, dictionary)
  }

  return (
    <div className="dl-character-cue-editor" data-testid="character-cue-editor">
      <EntityPickerInput
        dictionary={dictionary}
        kind="characters"
        value={character}
        onChange={handleChange}
        placeholder="角色"
      />
    </div>
  )
}
