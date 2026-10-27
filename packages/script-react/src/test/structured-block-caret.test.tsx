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

describe('virtual cursor registration', () => {
  it('registers the package extension once', () => {
    const { editor, element } = createEditor()
    expect(
      editor.extensionManager.extensions.filter((extension) => extension.name === 'virtualCursor'),
    ).toHaveLength(1)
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
