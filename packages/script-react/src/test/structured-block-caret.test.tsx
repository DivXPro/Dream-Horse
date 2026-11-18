import { describe, expect, it } from 'vitest'
import { fireEvent } from '@testing-library/react'
import {
  createMemoryEntityDictionary,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import type { Editor } from '@tiptap/core'
import { createScriptEditor } from '../index.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor() {
  const session = createDramaSession(seedFeatureFilm())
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
  editor.commands.insertContentAt(editor.state.doc.content.size, [
    {
      type: 'sceneHeading',
      attrs: { blockId: 'caret_heading' },
      content: [{ type: 'text', text: 'INT. 仓库 - 夜' }],
    },
    {
      type: 'characterCue',
      attrs: { blockId: 'caret_cue' },
      content: [{ type: 'text', text: '阿明' }],
    },
    { type: 'transition', attrs: { blockId: 'caret_transition', kind: 'cut-to' } },
    { type: 'transition', attrs: { blockId: 'caret_blank_transition', kind: null } },
    {
      type: 'transition',
      attrs: { blockId: 'caret_legacy', kind: null },
      content: [{ type: 'text', text: '慢慢化出' }],
    },
    {
      type: 'action',
      attrs: { blockId: 'caret_action' },
      content: [{ type: 'text', text: '雨落下。' }],
    },
    { type: 'action', attrs: { blockId: 'caret_empty_action' } },
  ])
  return { editor, element }
}

function block(editor: Editor, blockId: string) {
  let found: { pos: number; nodeSize: number } | null = null
  editor.state.doc.descendants((node, pos) => {
    if (node.attrs.blockId === blockId) {
      found = { pos, nodeSize: node.nodeSize }
      return false
    }
    return true
  })
  const result = found as { pos: number; nodeSize: number } | null
  if (!result) throw new Error(`block not found: ${blockId}`)
  return result
}

function blockDom(editor: Editor, blockId: string): HTMLElement {
  const dom = editor.view.nodeDOM(block(editor, blockId).pos)
  if (!(dom instanceof HTMLElement)) throw new Error(`block DOM not found: ${blockId}`)
  return dom
}

describe('virtual cursor registration', () => {
  it('registers the package extension once', () => {
    const { editor, element } = createEditor()
    expect(
      editor.extensionManager.extensions.filter((extension) => extension.name === 'virtualCursor'),
    ).toHaveLength(1)
    expect(
      editor.extensionManager.extensions.filter(
        (extension) => extension.name === 'structuredCaret',
      ),
    ).toHaveLength(1)
    editor.destroy()
    element.remove()
  })
})

describe('structured caret ownership', () => {
  it.each([
    ['caret_heading', true],
    ['caret_cue', true],
    ['caret_transition', true],
    ['caret_blank_transition', true],
    // A legacy transition (kind null + raw text) is a real text surface.
    ['caret_legacy', false],
    ['caret_action', false],
  ])('marks %s only while it owns the caret', (blockId, expected) => {
    const { editor, element } = createEditor()
    const { pos, nodeSize } = block(editor, blockId)
    editor.commands.setTextSelection(pos + nodeSize - 1)
    expect(blockDom(editor, blockId).classList.contains('dl-structured-block-caret')).toBe(
      expected,
    )
    expect(editor.view.dom.classList.contains('dl-structured-caret-active')).toBe(expected)
    editor.destroy()
    element.remove()
  })

  it('does not mark a structured block for a range selection', () => {
    const { editor, element } = createEditor()
    const { pos } = block(editor, 'caret_heading')
    editor.commands.setTextSelection({ from: pos + 1, to: pos + 2 })
    expect(
      blockDom(editor, 'caret_heading').classList.contains('dl-structured-block-caret'),
    ).toBe(false)
    editor.destroy()
    element.remove()
  })

  it('renders the caret only in the structured node views', async () => {
    const { editor, element } = createEditor()
    await nextTick()
    for (const blockId of ['caret_heading', 'caret_cue', 'caret_transition']) {
      expect(blockDom(editor, blockId).querySelector('.dl-structured-caret')).not.toBeNull()
    }
    expect(blockDom(editor, 'caret_legacy').querySelector('.dl-structured-caret')).toBeNull()
    expect(blockDom(editor, 'caret_action').querySelector('.dl-structured-caret')).toBeNull()
    editor.destroy()
    element.remove()
  })

  it('places the caret at the transition end from its right-side tail', async () => {
    const { editor, element } = createEditor()
    await nextTick()
    const { pos, nodeSize } = block(editor, 'caret_transition')
    // Caret elsewhere first, so the assertion proves the tail moved it.
    editor.commands.setTextSelection(block(editor, 'caret_action').pos + 1)

    const tail = blockDom(editor, 'caret_transition').querySelector<HTMLElement>(
      '.dl-transition-tail',
    )
    expect(tail).not.toBeNull()
    fireEvent.mouseDown(tail!)

    expect(editor.state.selection.from).toBe(pos + nodeSize - 1)
    expect(editor.state.selection.$from.parent.type.name).toBe('transition')
    editor.destroy()
    element.remove()
  })
})

describe('structured block picker state', () => {
  it.each(['caret_heading', 'caret_cue', 'caret_transition'])(
    'marks the picker open only while %s is editing',
    async (blockId) => {
      const { editor, element } = createEditor()
      await nextTick()
      const dom = blockDom(editor, blockId).querySelector<HTMLElement>('[data-block-type]')!
      expect(dom).not.toHaveAttribute('data-picker-open')
      fireEvent.click(dom.querySelector('.dl-heading-segment')!)
      await nextTick()
      expect(dom).toHaveAttribute('data-picker-open', '')
      expect(editor.view.dom.classList.contains('dl-picker-open')).toBe(true)
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
      await nextTick()
      expect(dom).not.toHaveAttribute('data-picker-open')
      expect(editor.view.dom.classList.contains('dl-picker-open')).toBe(false)
      editor.destroy()
      element.remove()
    },
  )
})
