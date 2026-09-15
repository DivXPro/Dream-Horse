import { describe, expect, it } from 'vitest'
import { createWorkspaceSession, seedFeatureFilm } from '@dreamloom/script-core'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { createScriptEditor } from '../index.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor() {
  const session = createWorkspaceSession(seedFeatureFilm())
  return createScriptEditor({
    session,
    episodeId: 'episode_001',
    format: 'hollywood',
    element: document.createElement('div'),
  })
}

function blockById(editor: Editor, blockId: string): PMNode | null {
  let found: PMNode | null = null
  editor.state.doc.descendants((node) => {
    if (found) return false
    if (node.attrs.blockId === blockId) {
      found = node
      return false
    }
    return true
  })
  return found
}

function posOfBlock(editor: Editor, blockId: string): number {
  let pos = -1
  editor.state.doc.descendants((node, nodePos) => {
    if (pos !== -1) return false
    if (node.attrs.blockId === blockId) {
      pos = nodePos
      return false
    }
    return true
  })
  if (pos === -1) throw new Error(`block not found: ${blockId}`)
  return pos
}

function pressKey(editor: Editor, init: KeyboardEventInit) {
  editor.view.dom.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
  )
}

describe('undo/redo 键盘快捷键(Mod = Mac Cmd / PC Ctrl)', () => {
  it('Mod-Z undoes the last edit, Mod-Shift-Z and Mod-Y redo it', async () => {
    const editor = createEditor()
    await nextTick()

    const pos = posOfBlock(editor, 'block_002')
    editor.commands.insertContentAt(pos + 1, { type: 'text', text: 'X' })
    expect(blockById(editor, 'block_002')?.textContent.startsWith('X')).toBe(true)

    // jsdom reports a non-Mac platform, so `Mod-` resolves to Ctrl here.
    pressKey(editor, { key: 'z', ctrlKey: true })
    expect(blockById(editor, 'block_002')?.textContent.startsWith('X')).toBe(false)

    pressKey(editor, { key: 'z', ctrlKey: true, shiftKey: true })
    expect(blockById(editor, 'block_002')?.textContent.startsWith('X')).toBe(true)

    pressKey(editor, { key: 'z', ctrlKey: true })
    expect(blockById(editor, 'block_002')?.textContent.startsWith('X')).toBe(false)

    pressKey(editor, { key: 'y', ctrlKey: true })
    expect(blockById(editor, 'block_002')?.textContent.startsWith('X')).toBe(true)

    editor.destroy()
  })
})
