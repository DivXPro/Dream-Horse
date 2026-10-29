import { describe, expect, it } from 'vitest'
import type { Editor } from '@tiptap/core'
import { loroSyncPluginKey } from 'loro-prosemirror'
import {
  createMemoryEntityStore,
  createWorkspaceSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import type { CharacterId } from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'
import { applyCharacterCueFields } from '../extensions/heading-editor/apply-fields.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor() {
  const session = createWorkspaceSession(seedFeatureFilm())
  const dictionary = createMemoryEntityStore(seedFeatureFilmEntities())
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    dictionary,
    element: document.createElement('div'),
  })
  return { session, dictionary, editor }
}

function findFirstNodePos(editor: Editor, type: string): number {
  let found = -1
  editor.state.doc.descendants((node, nodePos) => {
    if (found === -1 && node.type.name === type) {
      found = nodePos
      return false
    }
    return true
  })
  if (found === -1) throw new Error(`no ${type} node found`)
  return found
}

/** The visible name segment of the first rendered cue. */
function firstCueSegment(editor: Editor): HTMLElement {
  const cue = editor.view.dom.querySelector('.dl-character-cue') as HTMLElement | null
  if (!cue) throw new Error('no character cue rendered')
  const segment = cue.querySelector('.dl-heading-segment') as HTMLElement | null
  if (!segment) throw new Error('no cue name segment rendered')
  return segment
}

describe('character cue linking', () => {
  it('unlinks a linked cue when the user edits its raw text', async () => {
    const { session, editor } = createEditor()
    await nextTick()
    const cuePos = findFirstNodePos(editor, 'characterCue')
    expect(editor.state.doc.nodeAt(cuePos)!.attrs.characterId).toBe('character_001')

    // Local typing inside the transparent raw text: the cue used to store the
    // characters invisibly. Editing the raw text now turns the cue unlinked.
    editor.view.dispatch(editor.state.tr.insertText('X', cuePos + 3))
    await nextTick()

    const node = editor.state.doc.nodeAt(cuePos)!
    expect(node.attrs.characterId).toBeNull()
    expect(node.textContent).toBe('林萧X')
    expect(firstCueSegment(editor).textContent).toBe('林萧X')

    // Durability: the unlink is a real document change and must have reached
    // the session snapshot (the Loro write-back runs in the same dispatch
    // cycle; the tick above is the harness's settle point).
    const block = session
      .exportSnapshot()
      .episodes['episode_001']?.blocks.find((candidate) => candidate.blockId === 'block_003')
    expect(block?.type).toBe('characterCue')
    if (block?.type !== 'characterCue') throw new Error('block_003 is not a character cue')
    expect(block.characterId).toBeNull()

    editor.destroy()
  })

  it('keeps the link when a character is picked through applyCharacterCueFields', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    const cuePos = findFirstNodePos(editor, 'characterCue')

    applyCharacterCueFields(editor, cuePos, { id: 'character_002' as CharacterId }, dictionary)
    await nextTick()

    const node = editor.state.doc.nodeAt(cuePos)!
    expect(node.attrs.characterId).toBe('character_002')
    expect(node.textContent).toBe('老周')
    expect(firstCueSegment(editor).textContent).toBe('老周')
    editor.destroy()
  })

  it('keeps the link when the picker canonicalizes the stored text after a rename', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    const cuePos = findFirstNodePos(editor, 'characterCue')

    // Rename the same dictionary id, leaving the cue's stored text stale. A
    // picker apply then rewrites the text while keeping the same characterId:
    // without CHARACTER_CUE_LINK_APPLY_META this looks like a raw-text edit and
    // would unlink the cue.
    dictionary.upsertCharacter({
      id: 'character_001' as CharacterId,
      name: '沈青',
      color: 'amber',
      createdAt: 0,
    })
    applyCharacterCueFields(editor, cuePos, { id: 'character_001' as CharacterId }, dictionary)
    await nextTick()

    const node = editor.state.doc.nodeAt(cuePos)!
    expect(node.attrs.characterId).toBe('character_001')
    expect(node.textContent).toBe('沈青')
    editor.destroy()
  })

  it('keeps the link for a non-local (remote/undo) text change', async () => {
    const { editor } = createEditor()
    await nextTick()
    const cuePos = findFirstNodePos(editor, 'characterCue')

    const tr = editor.state.tr.insertText('X', cuePos + 3)
    tr.setMeta(loroSyncPluginKey, { type: 'non-local-updates' })
    editor.view.dispatch(tr)
    await nextTick()

    const node = editor.state.doc.nodeAt(cuePos)!
    expect(node.attrs.characterId).toBe('character_001')
    expect(node.textContent).toBe('林萧X')
    editor.destroy()
  })

  it('leaves an already-unlinked cue unlinked when typing', async () => {
    const { editor } = createEditor()
    await nextTick()
    const cuePos = findFirstNodePos(editor, 'characterCue')
    const node = editor.state.doc.nodeAt(cuePos)!
    editor.view.dispatch(
      editor.state.tr.setNodeMarkup(cuePos, undefined, {
        ...node.attrs,
        characterId: null,
      }),
    )
    await nextTick()
    expect(editor.state.doc.nodeAt(cuePos)!.attrs.characterId).toBeNull()

    expect(() => {
      editor.view.dispatch(editor.state.tr.insertText('X', cuePos + 3))
    }).not.toThrow()
    await nextTick()

    const updated = editor.state.doc.nodeAt(cuePos)!
    expect(updated.attrs.characterId).toBeNull()
    expect(updated.textContent).toBe('林萧X')
    expect(firstCueSegment(editor).textContent).toBe('林萧X')
    editor.destroy()
  })
})
