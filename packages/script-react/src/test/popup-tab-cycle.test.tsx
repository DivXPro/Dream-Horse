import { afterEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { fireEvent, waitFor } from '@testing-library/react'
import {
  createMemoryEntityDictionary,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))
const mounted: { editor: ReturnType<typeof createScriptEditor>; element: HTMLElement }[] = []

function createEditor(element = document.createElement('div')) {
  const session = createDramaSession(seedFeatureFilm())
  const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    dictionary,
    element,
  })
  mounted.push({ editor, element })
  return editor
}

const waitForPopup = () =>
  waitFor(
    () => {
      const popup = document.body.querySelector('.dl-option-popup')
      expect(popup).not.toBeNull()
      return popup!
    },
    { timeout: 5_000 },
  )

const waitForNoPopup = () =>
  waitFor(
    () => expect(document.body.querySelector('.dl-option-popup')).toBeNull(),
    { timeout: 5_000 },
  )

afterEach(async () => {
  vi.useRealTimers()
  const entries = mounted.splice(0)
  for (const { editor } of entries) {
    if (!editor.isDestroyed) editor.destroy()
  }
  await waitForNoPopup()
  for (const { element } of entries) {
    if (element.isConnected) element.remove()
  }
})

describe('Tab inside an open option popup', () => {
  it('cycles the block whose picker was clicked open, not the caret block', async () => {
    const editor = createEditor()
    await nextTick()

    // The caret sits in the FIRST action block…
    let actionPos = -1
    editor.state.doc.forEach((node, offset) => {
      if (actionPos === -1 && node.type.name === 'action') actionPos = offset
    })
    editor.commands.setTextSelection(actionPos + 1)

    // …but the user clicks open the character cue's picker. The document
    // selection follows the edited block (DOM focus stays with the popup).
    const cue = editor.view.dom.querySelector('.dl-character-cue') as HTMLElement
    act(() => {
      fireEvent.click(cue.querySelector('.dl-heading-segment')!)
    })
    expect(editor.state.selection.$from.node(1).type.name).toBe('characterCue')
    const popup = await waitForPopup()

    // Tab from inside the popup cycles THE CUE, leaving the caret's action
    // block untouched.
    act(() => {
      fireEvent.keyDown(popup!.querySelector('.dl-option-item') ?? popup!, {
        key: 'Tab',
        bubbles: true,
      })
    })
    const types: string[] = []
    editor.state.doc.forEach((node) => types.push(node.type.name))
    // 林萧's cue became an action (carrying its text); the original action
    // block above is unchanged.
    expect(types.filter((type) => type === 'characterCue')).toHaveLength(1)
    expect(editor.state.doc.child(1).type.name).toBe('action')
    expect(editor.state.doc.child(1).textContent).toBe('雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。')
    expect(editor.state.doc.child(2).type.name).toBe('action')
    expect(editor.state.doc.child(2).textContent).toBe('林萧')
    await waitForNoPopup()
  })

  it('still cycles the block format (and the popup unmounts)', async () => {
    const editor = createEditor()
    await nextTick()

    // Append a blank action and Tab-cycle it into a cue: the picker
    // auto-opens with the focus inside the popup, where ProseMirror's own
    // keymap cannot hear the key.
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'action',
        attrs: { blockId: 'block_blank' },
      })
    })
    await nextTick()
    let pos = -1
    editor.state.doc.forEach((node, offset) => {
      if (node.attrs.blockId === 'block_blank') pos = offset
    })
    editor.commands.setTextSelection(pos + 1)
    act(() => {
      editor.commands.cycleBlockType()
    })
    expect(editor.state.doc.lastChild!.type.name).toBe('characterCue')
    const popup = await waitForPopup()

    // Tab from INSIDE the popup cycles the cue back to an action.
    act(() => {
      fireEvent.keyDown(popup!.querySelector('.dl-option-item') ?? popup!, {
        key: 'Tab',
        bubbles: true,
      })
    })
    expect(editor.state.doc.lastChild!.type.name).toBe('action')
    await waitForNoPopup()
  })

  it('opens the transition picker when the next Tab arrives before an animation frame', async () => {
    const container = document.body.appendChild(document.createElement('div'))
    const editor = createEditor(container)
    await nextTick()
    act(() => {
      const insertPos = editor.state.doc.content.size
      editor.commands.insertContentAt(insertPos, {
        type: 'action',
        attrs: { blockId: 'block_blank' },
      })
      editor.commands.setTextSelection(insertPos + 1)
      editor.view.focus()
      fireEvent.keyDown(editor.view.dom, { key: 'Tab' })
    })
    const search = await waitFor(() => {
      const input = document.querySelector('.dl-option-popup .dl-entity-combobox-input')
      expect(input).toHaveFocus()
      return input!
    })

    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    try {
      await act(async () => {
        fireEvent.keyDown(search, { key: 'Tab' })
      })
      expect(editor.state.selection.$from.parent.type.name).toBe('action')
      act(() => {
        fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
      })
      expect(editor.state.selection.$from.parent.type.name).toBe('transition')
    } finally {
      vi.useRealTimers()
    }

    await waitFor(() => {
      expect(document.querySelector('.dl-option-popup [data-option-value="cut-to"]')).toBeVisible()
    })
  })
})
