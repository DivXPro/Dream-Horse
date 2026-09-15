import { describe, expect, it } from 'vitest'
import { fireEvent } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import {
  createMemoryEntityDictionary,
  createWorkspaceSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'
import type { EntityComboboxProps } from '../extensions/heading-editor/EntityCombobox.js'
import { registerScriptComponents } from '../component-registry.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

/**
 * Picking a character used to end with the popup closing and the editor
 * blurred. The pick must hand the flow over to "continue writing": land the
 * caret in the dialogue below the cue (inserting one first when missing).
 */
function createEditor() {
  const StubCombobox = (props: EntityComboboxProps) => (
    <button
      type="button"
      data-testid="stub-combobox"
      onClick={() => {
        props.onChange({ id: 'character_002' })
        props.onClose()
      }}
    >
      stub
    </button>
  )
  const unregister = registerScriptComponents({ pickers: { entityCombobox: StubCombobox } })
  const session = createWorkspaceSession(seedFeatureFilm())
  const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    dictionary,
    element: document.createElement('div'),
  })
  return { editor, unregister }
}

function blocks(editor: Editor): PMNode[] {
  const out: PMNode[] = []
  editor.state.doc.forEach((node) => out.push(node))
  return out
}

describe('角色块选人后继续写作', () => {
  it('下方已有 dialogue：光标落到那段 dialogue 末尾，不新增块', async () => {
    const { editor, unregister } = createEditor()
    await nextTick()
    const cue = editor.view.dom.querySelector('.dl-character-cue') as HTMLElement
    const before = blocks(editor).length

    fireEvent.click(cue.querySelector('.dl-heading-segment') as HTMLElement)
    await nextTick()
    fireEvent.click(cue.querySelector('[data-testid="stub-combobox"]') as HTMLElement)
    await nextTick()

    // The pick itself applied through the normal cue-field path.
    const all = blocks(editor)
    const cueIndex = all.findIndex((node) => node.attrs.blockId === 'block_003')
    expect(all[cueIndex]!.attrs.characterId).toBe('character_002')
    expect(all[cueIndex]!.textContent).toBe('老周')
    // No new block: the cue was re-picked, not freshly created.
    expect(all.length).toBe(before)
    // The caret continues in the dialogue right below the cue, at its end.
    const { $from } = editor.state.selection
    expect($from.parent.type.name).toBe('dialogue')
    expect($from.parent.attrs.blockId).toBe('block_004')
    expect($from.parentOffset).toBe($from.parent.content.size)
    editor.destroy()
    unregister()
  })

  it('文档末尾 cue 选人：下方新增空白 dialogue，光标进入', async () => {
    const { editor, unregister } = createEditor()
    await nextTick()
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: 'characterCue',
      attrs: { blockId: 'block_tail_cue', characterId: null },
    })
    await nextTick()
    const cues = editor.view.dom.querySelectorAll('.dl-character-cue')
    const tailCue = cues[cues.length - 1] as HTMLElement

    fireEvent.click(tailCue.querySelector('.dl-heading-segment') as HTMLElement)
    await nextTick()
    fireEvent.click(tailCue.querySelector('[data-testid="stub-combobox"]') as HTMLElement)
    await nextTick()

    const all = blocks(editor)
    const cueIndex = all.findIndex((node) => node.attrs.blockId === 'block_tail_cue')
    const inserted = all[cueIndex + 1]
    expect(inserted).toBeDefined()
    expect(inserted!.type.name).toBe('dialogue')
    expect(inserted!.textContent).toBe('')
    expect(editor.state.selection.$from.parent.attrs.blockId).toBe(inserted!.attrs.blockId)
    editor.destroy()
    unregister()
  })
})
