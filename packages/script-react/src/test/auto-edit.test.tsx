import { describe, expect, it } from 'vitest'
import { act } from 'react'
import { fireEvent, waitFor } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import {
  createMemoryEntityDictionary,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'
import { autoEditBlockKey } from '../extensions/auto-edit.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor() {
  const session = createDramaSession(seedFeatureFilm())
  const dictionary = createMemoryEntityDictionary(seedFeatureFilmEntities())
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    dictionary,
    element: document.createElement('div'),
  })
  return { session, dictionary, editor }
}

function caretInto(editor: Editor, type: string): void {
  let pos = -1
  let size = 0
  editor.state.doc.forEach((node, offset) => {
    if (pos === -1 && node.type.name === type) {
      pos = offset
      size = node.nodeSize
    }
  })
  if (pos === -1) throw new Error(`no block of type ${type}`)
  editor.commands.setTextSelection(pos + size - 1)
}

const waitForOption = (text: string) =>
  waitFor(() => {
    const option = Array.from(document.body.querySelectorAll('.dl-option-item')).find(
      (item) => item.textContent === text,
    ) as HTMLElement | undefined
    if (!option) throw new Error(`option not found: ${text}`)
    return option
  }, { timeout: 5_000 })

/** Click a popup option the way Base UI expects a real mouse selection. */
async function pickOption(text: string) {
  const option = await waitForOption(text)
  act(() => {
    fireEvent.pointerDown(option)
    fireEvent.click(option)
  })
}

const popupOpen = () => document.body.querySelector('.dl-option-popup') !== null

const popupInput = () =>
  document.body.querySelector('.dl-entity-combobox-input') as HTMLInputElement

const waitForPopup = () =>
  waitFor(() => expect(popupOpen()).toBe(true), { timeout: 5_000 })

const waitForNoPopup = () =>
  waitFor(() => expect(popupOpen()).toBe(false), { timeout: 5_000 })

describe('auto-open pickers for freshly created structured blocks', () => {
  it('insertNextBlock does not tag a prose target', async () => {
    const { editor } = createEditor()
    await nextTick()

    caretInto(editor, 'action')
    act(() => {
      editor.commands.insertNextBlock()
    })
    await nextTick()
    expect(autoEditBlockKey.getState(editor.state)?.blockId ?? null).toBeNull()
    editor.destroy()
  })

  it('a cue created by Enter opens its character picker without a click', async () => {
    const { editor } = createEditor()
    await nextTick()

    caretInto(editor, 'dialogue')
    act(() => {
      editor.commands.insertNextBlock()
    })

    // Blocks: 0 heading / 1 action / 2 cue / 3 dialogue / 4 NEW cue — the tag
    // is consumed by the new cue's node view and its picker is open.
    await waitFor(() => {
      const newCue = editor.view.dom.querySelectorAll('.dl-character-cue')[1] as HTMLElement | undefined
      expect(newCue).toBeDefined()
      expect(newCue!.querySelector('[data-testid="character-cue-editor"]')).not.toBeNull()
    })
    expect(autoEditBlockKey.getState(editor.state)?.blockId ?? null).toBeNull()
    await waitForPopup()

    // Picking applies and closes.
    await pickOption('林萧')
    await waitForNoPopup()
    const inserted = editor.state.doc.child(4)
    expect(inserted.type.name).toBe('characterCue')
    expect(inserted.attrs.characterId).toBe('character_001')
    expect(inserted.textContent).toBe('林萧')
    editor.destroy()
  })

  it('a heading created by Enter walks I/O → set → time and applies each pick', async () => {
    const { editor } = createEditor()
    await nextTick()
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'transition',
        attrs: { blockId: 'block_transition' },
        content: [{ type: 'text', text: '切至：' }],
      })
    })
    await nextTick()

    caretInto(editor, 'transition')
    const headingCount = editor.view.dom.querySelectorAll('.dl-scene-heading').length
    act(() => {
      editor.commands.insertNextBlock()
    })

    // First field (hollywood order): the I/O select is open on the new heading.
    const heading = await waitFor(() => {
      const headings = editor.view.dom.querySelectorAll('.dl-scene-heading')
      expect(headings).toHaveLength(headingCount + 1)
      return headings[headings.length - 1] as HTMLElement
    })
    await waitFor(() => expect(heading.querySelector('[aria-label="内景/外景"]')).not.toBeNull())
    await waitForPopup()

    // Picking 外 applies and advances to the set combobox.
    await pickOption('外')
    await waitFor(() => expect(heading.querySelector('[aria-label="布景"]')).not.toBeNull())
    await waitFor(() => expect(popupInput()).not.toBeNull())

    // Picking the set applies and advances to the time-of-day select.
    await pickOption('旧货码头')
    await waitFor(() => expect(heading.querySelector('[aria-label="时段"]')).not.toBeNull())
    await waitForPopup()

    // Picking the time (the last field) saves the heading and appends an
    // empty action below, caret moved inside — no next picker opens.
    const childCount = editor.state.doc.childCount
    await pickOption('夜')
    await waitForNoPopup()
    await waitFor(() => expect(editor.state.doc.childCount).toBe(childCount + 1))

    await waitFor(() => {
      expect(
        Array.from(heading.querySelectorAll('.dl-heading-segment')).map((segment) => segment.textContent),
      ).toEqual(['外', '旧货码头', '夜'])
    })
    const inserted = editor.state.doc.lastChild!
    expect(inserted.type.name).toBe('action')
    expect(inserted.textContent).toBe('')
    expect(editor.state.selection.$from.node(1)).toBe(inserted)
    editor.destroy()
  })

  it('ends the flow and keeps committed fields when final action insertion fails', async () => {
    const { editor } = createEditor()
    await nextTick()
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'transition',
        attrs: { blockId: 'block_transition' },
        content: [{ type: 'text', text: '切至：' }],
      })
    })
    await nextTick()
    caretInto(editor, 'transition')
    act(() => {
      editor.commands.insertNextBlock()
    })
    await waitForPopup()

    await pickOption('外')
    await pickOption('旧货码头')

    const originalPos = editor.state.doc.childCount - 1
    const original = () => editor.state.doc.child(originalPos)
    const childCount = editor.state.doc.childCount
    // A range selection makes insertNextBlock reject the final insertion
    // (its contract: non-empty selection → false) — the flow must still end
    // with the committed fields intact.
    let selectionAtCommit: { from: number; to: number } | null = null
    const createRangeSelection = () => {
      editor.off('update', createRangeSelection)
      editor.commands.setTextSelection({ from: originalPos + 1, to: originalPos + 2 })
      selectionAtCommit = { from: editor.state.selection.from, to: editor.state.selection.to }
    }
    editor.on('update', createRangeSelection)
    await pickOption('夜')
    await waitForNoPopup()

    expect(original().attrs.intExt).toBe('EXT')
    expect(original().attrs.setId).toBe('set_001')
    expect(original().attrs.timeOfDay).toBe('夜')
    expect(original().textContent).toBe('外. 旧货码头 - 夜')
    expect(editor.state.doc.childCount).toBe(childCount)
    expect(editor.view.dom.querySelector('[aria-label="内景/外景"]')).toBeNull()
    // The rejected close must not fall into the manual-caret path: the range
    // selection survives untouched — no collapse to the heading end, no
    // caret restore, no refocus.
    expect(editor.state.selection.from).toBe(selectionAtCommit!.from)
    expect(editor.state.selection.to).toBe(selectionAtCommit!.to)
    editor.destroy()
  })

  it('ends the flow without inserting when the selection has left the heading', async () => {
    const { editor } = createEditor()
    await nextTick()
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'transition',
        attrs: { blockId: 'block_transition' },
        content: [{ type: 'text', text: '切至：' }],
      })
    })
    await nextTick()
    caretInto(editor, 'transition')
    act(() => {
      editor.commands.insertNextBlock()
    })
    await waitForPopup()

    await pickOption('外')
    await pickOption('旧货码头')

    const originalPos = editor.state.doc.childCount - 1
    const original = () => editor.state.doc.child(originalPos)
    const childCount = editor.state.doc.childCount
    const moveSelectionOutsideHeading = () => {
      editor.off('update', moveSelectionOutsideHeading)
      caretInto(editor, 'action')
    }
    editor.on('update', moveSelectionOutsideHeading)
    await pickOption('夜')
    await waitForNoPopup()

    expect(editor.state.selection.$from.node(1).type.name).toBe('action')
    expect(editor.state.doc.childCount).toBe(childCount)
    expect(original().attrs.intExt).toBe('EXT')
    expect(original().attrs.setId).toBe('set_001')
    expect(original().attrs.timeOfDay).toBe('夜')
    expect(original().textContent).toBe('外. 旧货码头 - 夜')
    expect(editor.view.dom.querySelector('[aria-label="内景/外景"]')).toBeNull()
    editor.destroy()
  })

  it.each([false, true])('Tab preserves the heading and continues into one action (reuse: %s)', async (reuse) => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'transition',
        attrs: { blockId: 'block_transition' },
        content: [{ type: 'text', text: '切至：' }],
      })
    })
    await nextTick()
    caretInto(editor, 'transition')
    act(() => {
      editor.commands.insertNextBlock()
    })
    await waitForPopup()

    const originalPos = editor.state.doc.childCount - 1
    const original = () => editor.state.doc.child(originalPos)
    const { sceneId, blockId } = original().attrs
    if (reuse) {
      act(() => {
        editor.commands.insertContentAt(editor.state.doc.content.size, {
          type: 'action',
          attrs: { blockId: 'block_existing_action' },
        }, { updateSelection: false })
      })
    }
    const firstOption = await waitFor(() => {
      const option = document.body.querySelector('.dl-option-item')
      if (!option) throw new Error('option not found')
      return option
    })
    fireEvent.keyDown(firstOption, { key: 'Tab' })
    await waitFor(() => expect(popupInput()).not.toBeNull())
    expect(original().attrs.intExt).toBe('INT')
    expect(original().textContent).toBe('')

    fireEvent.change(popupInput(), { target: { value: '旧货码头 ' } })
    fireEvent.keyDown(popupInput(), { key: 'Tab' })
    await waitFor(() => expect(original().attrs.setId).toBe('set_001'))
    expect(dictionary.getSets()).toHaveLength(2)

    const night = await waitForOption('夜')
    const childCount = editor.state.doc.childCount
    fireEvent.keyDown(night, { key: 'Tab' })
    await waitForNoPopup()
    await waitFor(() => expect(editor.state.doc.childCount).toBe(childCount + (reuse ? 0 : 1)))
    expect(original().type.name).toBe('sceneHeading')
    expect(original().attrs).toMatchObject({ sceneId, blockId, setId: 'set_001', timeOfDay: '' })
    expect(editor.state.doc.childCount).toBe(childCount + (reuse ? 0 : 1))
    const action = editor.state.doc.child(originalPos + 1)
    expect(action.type.name).toBe('action')
    expect(action.textContent).toBe('')
    if (reuse) expect(action.attrs.blockId).toBe('block_existing_action')
    expect(editor.state.selection.$from.parent).toBe(action)
    editor.destroy()
  })

  it('ends the flow without cycling another block when the selection has left the heading', async () => {
    const { editor } = createEditor()
    await nextTick()
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'transition',
        attrs: { blockId: 'block_transition' },
        content: [{ type: 'text', text: '切至：' }],
      })
    })
    await nextTick()
    caretInto(editor, 'transition')
    act(() => {
      editor.commands.insertNextBlock()
    })
    await waitForPopup()

    const ext = await waitForOption('外')
    fireEvent.keyDown(ext, { key: 'Tab' })
    await waitFor(() => expect(popupInput()).not.toBeNull())
    fireEvent.keyDown(popupInput(), { key: 'Tab' })
    const night = await waitForOption('夜')

    const originalPos = editor.state.doc.childCount - 1
    const original = () => editor.state.doc.child(originalPos)
    const originalBlockId = original().attrs.blockId
    const childCount = editor.state.doc.childCount
    caretInto(editor, 'action')
    const otherAction = editor.state.selection.$from.node(1)
    fireEvent.keyDown(night, { key: 'Tab' })
    await waitForNoPopup()

    expect(editor.state.doc.childCount).toBe(childCount)
    expect(original().type.name).toBe('sceneHeading')
    expect(original().attrs.blockId).toBe(originalBlockId)
    expect(editor.state.selection.$from.node(1)).toBe(otherAction)
    editor.destroy()
  })

  it('uses set → time → I/O order for the asian format', async () => {
    const { session, editor } = createEditor()
    session.setPreferredFormat('asian')
    await nextTick()
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'transition',
        attrs: { blockId: 'block_transition' },
        content: [{ type: 'text', text: '切至：' }],
      })
    })
    await nextTick()
    caretInto(editor, 'transition')
    act(() => {
      editor.commands.insertNextBlock()
    })
    await waitFor(() => expect(popupInput()).not.toBeNull())

    fireEvent.keyDown(popupInput(), { key: 'Tab' })
    await waitFor(() => expect(editor.view.dom.querySelector('[aria-label="时段"]')).not.toBeNull())
    // The pickers' triggers live in the editor DOM (the test element is
    // detached from document.body; only the popup portals reach it).

    const day = await waitForOption('日')
    fireEvent.keyDown(day, { key: 'Tab' })
    await waitFor(() => expect(editor.view.dom.querySelector('[aria-label="内景/外景"]')).not.toBeNull())
    editor.destroy()
  })

  it('an outside press on a set draft cancels the flow without saving it', async () => {
    const { dictionary, editor } = createEditor()
    await nextTick()
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'transition',
        attrs: { blockId: 'block_transition' },
        content: [{ type: 'text', text: '切至：' }],
      })
    })
    await nextTick()
    caretInto(editor, 'transition')
    act(() => {
      editor.commands.insertNextBlock()
    })
    await waitForPopup()

    const originalPos = editor.state.doc.childCount - 1
    const original = () => editor.state.doc.child(originalPos)
    const childCount = editor.state.doc.childCount

    // Apply the I/O field, then type a set draft and click outside.
    // The EntityCombobox's outside-commit is a MANUAL-edit behavior: inside
    // the continuous flow an outside press must discard the draft and end
    // the sequence — not mint a set and open the time picker.
    await pickOption('外')
    await waitFor(() => expect(popupInput()).not.toBeNull())
    fireEvent.change(popupInput(), { target: { value: '未保存地点' } })
    fireEvent.pointerDown(document.body)
    await waitForNoPopup()

    expect(original().attrs.intExt).toBe('EXT') // the applied field survives
    expect(original().attrs.setId).toBeNull()
    expect(original().textContent).not.toContain('未保存地点')
    expect(dictionary.getSets()).toHaveLength(2)
    expect(editor.state.doc.childCount).toBe(childCount)
    expect(editor.view.dom.querySelector('[aria-label="时段"]')).toBeNull()
    editor.destroy()
  })

  it('dismissing the first field cancels the whole sequence', async () => {
    const { editor } = createEditor()
    await nextTick()
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'transition',
        attrs: { blockId: 'block_transition' },
        content: [{ type: 'text', text: '切至：' }],
      })
    })
    await nextTick()
    caretInto(editor, 'transition')
    act(() => {
      editor.commands.insertNextBlock()
    })
    await waitForPopup()

    // Outside press dismisses the I/O select without a pick: no advance.
    act(() => {
      fireEvent.pointerDown(document.body)
      fireEvent.mouseDown(document.body)
    })
    await waitForNoPopup()
    const headings = editor.view.dom.querySelectorAll('.dl-scene-heading')
    const heading = headings[headings.length - 1] as HTMLElement
    // Back to three placeholder segments — not advanced to the set editor.
    expect(heading.querySelector('[aria-label="布景"]')).toBeNull()
    expect(heading.querySelectorAll('.dl-heading-segment')).toHaveLength(3)
    editor.destroy()
  })
})
