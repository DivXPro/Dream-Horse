import { describe, expect, it } from 'vitest'
import { act } from 'react'
import { fireEvent, waitFor } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import { Slice } from '@tiptap/pm/model'
import {
  createDramaSession,
  seedFeatureFilm,
  setPreferredFormat,
} from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor(format: 'hollywood' | 'asian' = 'hollywood') {
  const session = createDramaSession(seedFeatureFilm())
  const editor = createScriptEditor({
    session,
    episodeId: 'episode_001',
    format,
    element: document.createElement('div'),
  })
  return { session, editor }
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

function theTransition(editor: Editor): {
  pos: number
  node: import('@tiptap/pm/model').Node
} {
  let found: { pos: number; node: import('@tiptap/pm/model').Node } | null = null
  editor.state.doc.forEach((node, offset) => {
    if (node.type.name === 'transition') found = { pos: offset, node }
  })
  if (!found) throw new Error('no transition block')
  return found
}

function blockRange(editor: Editor, blockId: string): { from: number; to: number } {
  let range: { from: number; to: number } | null = null
  editor.state.doc.forEach((node, offset) => {
    if (node.attrs.blockId === blockId) {
      range = { from: offset + 1, to: offset + node.nodeSize - 1 }
    }
  })
  if (!range) throw new Error(`block not found: ${blockId}`)
  return range
}

/** Click a popup option the way Base UI expects a real mouse selection. */
function pickOption(text: string) {
  const option = Array.from(
    document.body.querySelectorAll('.dl-option-item .dl-option-item-label'),
  ).find((item) => item.textContent === text) as HTMLElement
  if (!option) throw new Error(`option not found: ${text}`)
  act(() => {
    fireEvent.pointerDown(option)
    fireEvent.click(option)
  })
}

const popupOpen = () => document.body.querySelector('.dl-option-popup') !== null

const waitForPopup = () =>
  waitFor(() => expect(popupOpen()).toBe(true), { timeout: 5_000 })

const waitForNoPopup = () =>
  waitFor(() => expect(popupOpen()).toBe(false), { timeout: 5_000 })

/** Dispatch handleTextInput exactly like prosemirror-view does. */
function textInputVerdict(editor: Editor, from: number, text: string): boolean {
  return (
    editor.view.someProp('handleTextInput', (fn) =>
      fn(editor.view, from, from, text, undefined as never),
    ) ?? false
  )
}

/** Cycle a fresh empty cue (Enter from dialogue) into an empty transition,
 *  the real Tab path: cue → action (wn) → transition + auto-edit tag. */
async function tabCycleIntoTransition(editor: Editor) {
  caretInto(editor, 'dialogue')
  act(() => {
    editor.commands.insertNextBlock()
  })
  await nextTick()
  await nextTick()
  act(() => {
    editor.commands.cycleBlockType()
  })
  await nextTick()
  act(() => {
    editor.commands.cycleBlockType()
  })
  await nextTick()
  await nextTick()
}

describe('structured transition block', () => {
  it('Tab-cycling into a transition auto-opens the kind picker; picking applies kind and clears text', async () => {
    const { editor } = createEditor()
    await nextTick()
    await tabCycleIntoTransition(editor)

    // The auto-edit tag was consumed by the transition's node view: its kind
    // picker is open without a click.
    await waitForPopup()

    pickOption('CUT TO:')
    await waitForNoPopup()
    const transition = theTransition(editor)
    expect(transition!.node.attrs.kind).toBe('cut-to')
    expect(transition!.node.textContent).toBe('')
    // The overlay shows the canonical hollywood label.
    const dom = editor.view.dom.querySelector('[data-block-type="transition"]')!
    expect(dom.querySelector('.dl-heading-segment')!.textContent).toBe('CUT TO:')
    editor.destroy()
  })

  it('renders the English term and keeps it on format switch', async () => {
    const { session, editor } = createEditor()
    await nextTick()
    await tabCycleIntoTransition(editor)
    pickOption('CUT TO:')
    await nextTick()
    const dom = editor.view.dom.querySelector('[data-block-type="transition"]')!
    expect(dom.querySelector('.dl-heading-segment')!.textContent).toBe('CUT TO:')

    // Transitions are English by convention in every format.
    act(() => setPreferredFormat(session, 'asian'))
    await nextTick()
    await nextTick()
    expect(dom.querySelector('.dl-heading-segment')!.textContent).toBe('CUT TO:')
    editor.destroy()
  })

  it('clicking the label reopens the picker and changes the kind', async () => {
    const { editor } = createEditor()
    await nextTick()
    await tabCycleIntoTransition(editor)
    pickOption('CUT TO:')
    await nextTick()

    const dom = editor.view.dom.querySelector('[data-block-type="transition"]')!
    act(() => {
      fireEvent.click(dom.querySelector('.dl-heading-segment')!)
    })
    await waitForPopup()
    pickOption('FADE OUT.')
    await nextTick()
    expect(theTransition(editor)!.node.attrs.kind).toBe('fade-out')
    expect(dom.querySelector('.dl-heading-segment')!.textContent).toBe('FADE OUT.')
    editor.destroy()
  })

  it('keeps the transition label readable without opening a picker in read-only mode', async () => {
    const { editor } = createEditor()
    try {
      await nextTick()
      await tabCycleIntoTransition(editor)
      pickOption('CUT TO:')
      await nextTick()
      act(() => editor.setEditable(false))

      const label = editor.view.dom.querySelector('[data-block-type="transition"] .dl-heading-segment')!
      act(() => fireEvent.click(label))
      await waitForNoPopup()
      expect(label.textContent).toBe('CUT TO:')
    } finally {
      editor.destroy()
    }
  })

  it('swallows text input and paste in a kind-ed transition, but not in a legacy one', async () => {
    const { editor } = createEditor()
    await nextTick()
    await tabCycleIntoTransition(editor)
    pickOption('CUT TO:')
    await nextTick()
    const kinded = theTransition(editor)!
    expect(textInputVerdict(editor, kinded.pos + 1, 'X')).toBe(true)
    editor.commands.setTextSelection(kinded.pos + 1)
    const pasteVerdict =
      editor.view.someProp('handlePaste', (fn) =>
        fn(editor.view, new Event('paste') as ClipboardEvent, Slice.empty),
      ) ?? false
    expect(pasteVerdict).toBe(true)

    // A legacy block (kind null + raw text) keeps free editing.
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'transition',
        attrs: { blockId: 'block_legacy_transition' },
        content: [{ type: 'text', text: '慢慢化出' }],
      })
    })
    await nextTick()
    const legacy = blockRange(editor, 'block_legacy_transition')
    expect(textInputVerdict(editor, legacy.to, 'X')).toBe(false)
    editor.destroy()
  })

  it('Backspace deletes a kind-ed transition whole, but edits a legacy one by char', async () => {
    const { editor } = createEditor()
    await nextTick()
    await tabCycleIntoTransition(editor)
    pickOption('CUT TO:')
    await nextTick()

    // Kind-ed: whole-block delete.
    const before = editor.state.doc.childCount
    caretInto(editor, 'transition')
    act(() => {
      editor.commands.deleteStructuredBlockAtCaret()
    })
    await nextTick()
    expect(editor.state.doc.childCount).toBe(before - 1)
    let transitionLeft = false
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'transition') transitionLeft = true
      return !transitionLeft
    })
    expect(transitionLeft).toBe(false)

    // Legacy: the command declines (falls through to default char backspace).
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'transition',
        attrs: { blockId: 'block_legacy_transition' },
        content: [{ type: 'text', text: '化出' }],
      })
    })
    await nextTick()
    caretInto(editor, 'transition')
    const declined = editor.commands.deleteStructuredBlockAtCaret()
    expect(declined).toBe(false)
    editor.destroy()
  })

  it('a legacy block renders its raw text without the picker overlay', async () => {
    const { editor } = createEditor()
    await nextTick()
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'transition',
        attrs: { blockId: 'block_legacy_transition' },
        content: [{ type: 'text', text: '慢慢化出' }],
      })
    })
    await nextTick()
    const dom = Array.from(
      editor.view.dom.querySelectorAll('[data-block-type="transition"]'),
    ).find((el) => el.textContent?.includes('慢慢化出'))!
    expect(dom.querySelector('.dl-heading-segment')).toBeNull()
    expect(dom.querySelector('.dl-transition-formatted')).toBeNull()
    editor.destroy()
  })
})
