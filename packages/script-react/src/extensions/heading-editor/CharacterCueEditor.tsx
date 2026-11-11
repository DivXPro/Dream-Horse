import { useState } from 'react'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { createId } from '@dreamloom/script-core'
import type { CharacterId, EntityDictionary } from '@dreamloom/script-core'
import { applyCharacterCueFields } from './apply-fields.js'
import { EntityCombobox } from './EntityCombobox.js'
import type { EntityRef } from './EntityCombobox.js'
import { useScriptComponents } from '../../component-registry.js'
import { tEditor, useScriptLanguage } from '../../i18n/index.js'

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
 * Hand the flow over to "continue writing": the caret moves into the dialogue
 * right below the cue — creating it first when missing, mirroring Enter's
 * cue → dialogue convention — so picking a character never leaves the editor
 * blurred. An existing dialogue below (re-picking a character on a finished
 * cue) is reused, not duplicated.
 */
function continueWritingAfterPick(editor: Editor, cuePos: number): void {
  const cue = editor.state.doc.nodeAt(cuePos)
  if (!cue) return
  const after = cuePos + cue.nodeSize
  const next = editor.state.doc.nodeAt(after)
  if (next?.type.name === 'dialogue') {
    // Content range is [after + 1, after + nodeSize - 1]: the latter is the
    // caret-at-end position, also for an empty dialogue.
    editor.commands.setTextSelection(after + next.nodeSize - 1)
  } else {
    editor.commands.insertContentAt(after, {
      type: 'dialogue',
      attrs: { blockId: createId('block') },
    })
    editor.commands.setTextSelection(after + 1)
  }
  // Synchronous, like the cue segment's mousedown: the `.focus()` command
  // defers to the next animation frame and would swallow a keystroke typed
  // immediately after the pick.
  editor.view.focus()
}

/**
 * Structured character-cue editor. Renders the character as a dictionary-backed
 * picker; any change applies it through `applyCharacterCueFields`, and a pick
 * hands the flow over to the dialogue below (see `continueWritingAfterPick`).
 */
export function CharacterCueEditor({ node, getPos, editor, dictionary, defaultOpen, onClose }: Props) {
  useScriptLanguage()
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
    continueWritingAfterPick(editor, pos)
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
        placeholder={tEditor('cue.fallback')}
        defaultOpen={defaultOpen ?? false}
      />
    </span>
  )
}
