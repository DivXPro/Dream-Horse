import '@testing-library/jest-dom/vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { act } from 'react'
import type { Editor } from '@tiptap/core'
import { createDramaSession, seedFeatureFilm } from '@dreamloom/script-core'
import { createScriptEditor, destroyScriptEditor } from '../index.js'
import { previewTextPluginKey } from '../extensions/preview-text.js'

// `act` needs the act environment flag; @testing-library/react sets it as a side
// effect of its import, and this suite renders no React component directly.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const cssPath = ['packages/script-react/src/styles.css', 'src/styles.css']
  .map((path) => resolve(process.cwd(), path))
  .find(existsSync)
if (!cssPath) throw new Error('styles.css not found')
const css = readFileSync(cssPath, 'utf8')

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

const ACTION_TEXT = '雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。'

const open: { editor: Editor; element: HTMLElement }[] = []

async function createEditor() {
  const element = document.createElement('div')
  document.body.appendChild(element)
  const editor = await act(async () => {
    const created = createScriptEditor({
      session: createDramaSession(seedFeatureFilm()),
      episodeId: 'episode_001',
      format: 'hollywood',
      element,
    })
    // The episode document arrives from the Loro bridge one tick later.
    await nextTick()
    return created
  })
  open.push({ editor, element })
  return editor
}

afterEach(async () => {
  for (const { editor, element } of open.splice(0)) {
    await act(async () => {
      destroyScriptEditor(editor)
    })
    element.remove()
  }
})

function blockPos(editor: Editor, blockId: string): number {
  let found = -1
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.attrs.blockId === blockId) {
      found = pos
      return false
    }
    return true
  })
  if (found === -1) throw new Error(`no block ${blockId}`)
  return found
}

function blockElement(editor: Editor, blockId: string): HTMLElement {
  const element = editor.view.dom.querySelector<HTMLElement>(`[data-block-id="${blockId}"]`)
  if (!element) throw new Error(`no block element ${blockId}`)
  return element
}

function previewWidgets(editor: Editor, blockId: string): NodeListOf<Element> {
  return blockElement(editor, blockId).querySelectorAll('.dl-preview-text')
}

describe('preview text', () => {
  it('renders the preview as a widget at the given character offset and clears it', async () => {
    const editor = await createEditor()
    act(() => {
      editor.commands.setPreviewText({ blockId: 'block_002', from: 3, text: '⟪改写中⟫' })
    })
    expect(previewWidgets(editor, 'block_002')).toHaveLength(1)
    // The widget sits between "雨水顺" and "着…": the offsets are characters of
    // the block's plain text, so a DOM-level read reveals the exact placement.
    expect(blockElement(editor, 'block_002').textContent).toBe(
      `雨水顺⟪改写中⟫${ACTION_TEXT.slice(3)}`,
    )

    act(() => {
      editor.commands.clearPreviewText()
    })
    expect(previewWidgets(editor, 'block_002')).toHaveLength(0)
    expect(blockElement(editor, 'block_002').textContent).toBe(ACTION_TEXT)
  })

  it('replaces the preview text on every streaming update instead of stacking widgets', async () => {
    const editor = await createEditor()
    for (const text of ['冷', '冷风', '冷风灌了进来。']) {
      act(() => {
        editor.commands.setPreviewText({ blockId: 'block_002', from: 0, text })
      })
    }
    expect(previewWidgets(editor, 'block_002')).toHaveLength(1)
    expect(blockElement(editor, 'block_002').textContent).toBe(`冷风灌了进来。${ACTION_TEXT}`)
  })

  it('counts inline mention atoms as zero characters when placing the widget', async () => {
    const editor = await createEditor()
    const pos = blockPos(editor, 'block_002')
    await act(async () => {
      editor.commands.insertContentAt(pos + 1, [
        { type: 'characterMention', attrs: { characterId: 'character_001' } },
      ])
      await nextTick()
    })
    const atomSize = editor.state.doc.nodeAt(pos + 1)!.nodeSize
    act(() => {
      editor.commands.setPreviewText({ blockId: 'block_002', from: 2, text: '⟪改写中⟫' })
    })
    const [decoration] = previewTextPluginKey.getState(editor.state)!.find()
    // Two characters of text sit behind the widget, but the atom in front of
    // them advances the document position without advancing the offset.
    expect(decoration!.from).toBe(pos + 1 + atomSize + 2)
  })

  it('never writes the preview into the document', async () => {
    const editor = await createEditor()
    const before = editor.state.doc
    const jsonBefore = JSON.stringify(editor.getJSON())
    act(() => {
      editor.commands.setPreviewText({ blockId: 'block_002', from: 0, text: '冷风灌了进来。' })
    })
    act(() => {
      editor.commands.setPreviewText({ blockId: 'block_002', from: 0, text: '冷风' })
    })
    expect(editor.state.doc.eq(before)).toBe(true)
    expect(JSON.stringify(editor.getJSON())).toBe(jsonBefore)
  })

  it('renders nothing for a block the document does not hold', async () => {
    const editor = await createEditor()
    act(() => {
      editor.commands.setPreviewText({ blockId: 'block_missing', from: 0, text: '改写中' })
    })
    expect(editor.view.dom.querySelectorAll('.dl-preview-text')).toHaveLength(0)
    expect(previewTextPluginKey.getState(editor.state)!.find()).toHaveLength(0)
  })

  it('keeps the preview anchored while the text around it changes', async () => {
    const editor = await createEditor()
    act(() => {
      editor.commands.setPreviewText({ blockId: 'block_002', from: 3, text: '⟪改写中⟫' })
    })
    const pos = blockPos(editor, 'block_002')
    await act(async () => {
      editor.commands.insertContentAt(pos + 1, '又')
      await nextTick()
    })
    const [decoration] = previewTextPluginKey.getState(editor.state)!.find()
    expect(decoration!.from).toBe(pos + 2 + 3)
  })
})

describe('preview text styles', () => {
  it('renders the preview in a muted, non-committal style', () => {
    const start = css.indexOf('.dl-preview-text {')
    expect(start).toBeGreaterThan(-1)
    const declarations = css.slice(start, css.indexOf('}', start))
    expect(declarations).toContain('color-mix(')
    expect(declarations).toContain('border-radius')
  })
})
