import { describe, expect, it } from 'vitest'
import { fireEvent } from '@testing-library/react'
import {
  createMemoryEntityDictionary,
  createWorkspaceSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import type { Editor } from '@tiptap/core'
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

function selectEnd(editor: Editor, blockId: string) {
  const { pos, nodeSize } = block(editor, blockId)
  editor.commands.setTextSelection(pos + nodeSize - 1)
}

describe('structured block caret decoration', () => {
  it('decorates only the supported structured block containing the collapsed selection', async () => {
    const { editor, element } = createEditor()
    await nextTick()
    const structuredIds = [
      'caret_heading',
      'caret_cue',
      'caret_transition',
      'caret_blank_transition',
    ]
    for (const blockId of structuredIds) {
      selectEnd(editor, blockId)
      await nextTick()
      for (const otherId of structuredIds) {
        expect(blockDom(editor, otherId).classList.contains('dl-structured-block-caret')).toBe(
          otherId === blockId,
        )
      }
    }
    for (const blockId of ['caret_legacy', 'caret_action']) {
      selectEnd(editor, blockId)
      await nextTick()
      expect(blockDom(editor, blockId).classList.contains('dl-structured-block-caret')).toBe(false)
    }
    editor.destroy()
    element.remove()
  })

  it('removes the decoration for a non-collapsed selection', async () => {
    const { editor, element } = createEditor()
    await nextTick()
    selectEnd(editor, 'caret_heading')
    await nextTick()
    expect(blockDom(editor, 'caret_heading').classList.contains('dl-structured-block-caret')).toBe(
      true,
    )
    const { from } = editor.state.selection
    editor.commands.setTextSelection({ from: from - 1, to: from })
    await nextTick()
    expect(blockDom(editor, 'caret_heading').classList.contains('dl-structured-block-caret')).toBe(
      false,
    )
    editor.destroy()
    element.remove()
  })
})

describe('ordinary text caret decoration', () => {
  it.each([0, 2, 4])('renders one widget at ordinary text offset %i', async (offset) => {
    const { editor, element } = createEditor()
    const { pos } = block(editor, 'caret_action')
    editor.commands.setTextSelection(pos + 1 + offset)
    await nextTick()
    expect(editor.view.dom.querySelectorAll('.dl-text-caret')).toHaveLength(1)
    expect(blockDom(editor, 'caret_action').classList.contains('dl-structured-block-caret')).toBe(
      false,
    )
    editor.destroy()
    element.remove()
  })

  it('renders one widget in an empty textblock', async () => {
    const { editor, element } = createEditor()
    selectEnd(editor, 'caret_empty_action')
    await nextTick()
    expect(editor.view.dom.querySelectorAll('.dl-text-caret')).toHaveLength(1)
    editor.destroy()
    element.remove()
  })

  it('removes the widget for a non-collapsed selection', () => {
    const { editor, element } = createEditor()
    const { pos } = block(editor, 'caret_action')
    editor.commands.setTextSelection({ from: pos + 1, to: pos + 3 })
    expect(editor.state.selection.empty).toBe(false)
    expect(editor.view.dom.querySelectorAll('.dl-text-caret')).toHaveLength(0)
    editor.destroy()
    element.remove()
  })

  it('uses a widget for legacy transitions and no widget for structured blocks', async () => {
    const { editor, element } = createEditor()
    selectEnd(editor, 'caret_legacy')
    await nextTick()
    expect(editor.view.dom.querySelectorAll('.dl-text-caret')).toHaveLength(1)
    for (const blockId of [
      'caret_heading',
      'caret_cue',
      'caret_transition',
      'caret_blank_transition',
    ]) {
      selectEnd(editor, blockId)
      await nextTick()
      expect(editor.view.dom.querySelectorAll('.dl-text-caret')).toHaveLength(0)
    }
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
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
      await nextTick()
      expect(dom).not.toHaveAttribute('data-picker-open')
      editor.destroy()
      element.remove()
    },
  )
})
