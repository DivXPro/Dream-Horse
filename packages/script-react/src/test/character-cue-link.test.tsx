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
    const { editor } = createEditor()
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
