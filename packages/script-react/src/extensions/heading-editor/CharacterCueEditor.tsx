import { useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { CharacterId, EntityDictionary } from '@dreamloom/script-core'
import { applyCharacterCueFields } from './apply-fields.js'
import { EntityCombobox } from './EntityCombobox.js'
import type { EntityRef } from './EntityCombobox.js'
import { useScriptComponents } from '../../component-registry.js'

type Props = {
  node: PMNode
  getPos: () => number | undefined
  editor: Editor
  dictionary: EntityDictionary
  /**
   * Open the popup as soon as the component mounts. Use it when mounting the
   * picker IS the explicit open gesture (clicking the cue segment).
   */
  defaultOpen?: boolean
  /** Any picker close (pick, Esc, outside press) ends the editing session. */
  onClose?: () => void
}

/**
 * Structured character-cue editor. Renders the character as a dictionary-backed
 * picker; any change applies it through `applyCharacterCueFields`.
 */
export function CharacterCueEditor({ node, getPos, editor, dictionary, defaultOpen, onClose }: Props) {
  const EntityComboboxImpl =
    useScriptComponents().pickers?.entityCombobox ?? EntityCombobox
  const characterId = node.attrs.characterId as CharacterId | null
  const initial: EntityRef | null = characterId
    ? { id: characterId }
    : node.textContent
      ? { name: node.textContent }
      : null
  const [character, setCharacter] = useState<EntityRef | null>(initial)

  const handleChange = (value: EntityRef | null) => {
    // A cue must always have a character. Clearing the picker must not poison
    // later edits or silently diverge the input from the node, so keep the
    // last committed character applied.
    if (value === null) return
    setCharacter(value)
    const pos = getPos()
    if (pos === undefined) return
    // `EntityRef` erases the id brand; the value is a real dictionary id at
    // runtime, so re-branding here is safe.
    const ref: { id: CharacterId } | { name: string } =
      'name' in value ? { name: value.name } : { id: value.id as CharacterId }
    applyCharacterCueFields(editor, pos, ref, dictionary)
  }

  // The popup closes with its focus dropped (finalFocus=false); report the
  // close so the node view can swap back to the read-only segment.
  const handleClose = () => onClose?.()

  return (
    <span className="dl-character-cue-editor" data-testid="character-cue-editor">
      <EntityComboboxImpl
        dictionary={dictionary}
        kind="characters"
        value={character}
        onChange={handleChange}
        onClose={handleClose}
        placeholder="角色"
        defaultOpen={defaultOpen ?? false}
      />
    </span>
  )
}
