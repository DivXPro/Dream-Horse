import { describe, expect, it } from 'vitest'
import {
  createMemoryEntityDictionary,
  createWorkspaceSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor() {
  const session = createWorkspaceSession(seedFeatureFilm())
  const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
  const element = document.createElement('div')
  document.body.appendChild(element)
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    dictionary,
    element,
  })
  return { session, dictionary, editor }
}

type Editor = ReturnType<typeof createScriptEditor>

/** The decorated DOM node for the top-level block at `index`. */
function blockDom(editor: Editor, index: number): HTMLElement {
  return editor.view.dom.children[index] as HTMLElement
}

describe('empty prose block placeholders', () => {
  it('decorates empty action/dialogue/subtitle/note blocks with data-placeholder', async () => {
    const { editor } = createEditor()
    await nextTick()
    const before = editor.view.dom.children.length
    editor.commands.insertContentAt(editor.state.doc.content.size, [
      { type: 'action', attrs: { blockId: 'ph_action' } },
      { type: 'dialogue', attrs: { blockId: 'ph_dialogue' } },
      { type: 'subtitle', attrs: { blockId: 'ph_subtitle' } },
      { type: 'note', attrs: { blockId: 'ph_note', visibility: 'normal' } },
      { type: 'transition', attrs: { blockId: 'ph_transition' } },
      { type: 'parenthetical', attrs: { blockId: 'ph_paren' } },
    ])
    await nextTick()

    const cases: [number, string | null][] = [
      [before, '动作'],
      [before + 1, '台词'],
      [before + 2, '字幕'],
      [before + 3, '旁注'],
      // Transition has no placeholder; the parenthetical does (its brackets
      // wrap the hint via CSS).
      [before + 4, null],
      [before + 5, '括注'],
    ]
    for (const [index, placeholder] of cases) {
      const dom = blockDom(editor, index)
      if (placeholder === null) {
        expect(dom.classList.contains('dl-block-empty')).toBe(false)
        expect(dom.getAttribute('data-placeholder')).toBeNull()
      } else {
        expect(dom.classList.contains('dl-block-empty')).toBe(true)
        expect(dom.getAttribute('data-placeholder')).toBe(placeholder)
      }
    }
    editor.destroy()
  })

  it('drops the decoration as soon as the block has text', async () => {
    const { editor } = createEditor()
    await nextTick()
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: 'action',
      attrs: { blockId: 'ph_typing' },
    })
    await nextTick()
    const index = editor.view.dom.children.length - 1
    expect(blockDom(editor, index).classList.contains('dl-block-empty')).toBe(true)

    const pos = editor.state.doc.resolve(editor.state.doc.content.size)
    editor.commands.insertContentAt(pos.pos - 1, '雨夜。')
    await nextTick()
    const dom = blockDom(editor, index)
    expect(dom.classList.contains('dl-block-empty')).toBe(false)
    expect(dom.getAttribute('data-placeholder')).toBeNull()
    editor.destroy()
  })
})

describe('subtitle block', () => {
  it('inserts via the toolbar command and cycles to action on Tab', async () => {
    const { editor } = createEditor()
    await nextTick()
    editor.commands.insertSubtitle()
    await nextTick()
    const last = editor.state.doc.lastChild!
    expect(last.type.name).toBe('subtitle')
    expect(last.attrs.blockId).toBeTruthy()

    editor.commands.setTextSelection(editor.state.doc.content.size - 1)
    editor.commands.cycleBlockType()
    await nextTick()
    expect(editor.state.doc.lastChild!.type.name).toBe('action')
    editor.destroy()
  })
})
