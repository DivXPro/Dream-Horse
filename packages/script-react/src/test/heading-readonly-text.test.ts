import { describe, expect, it } from 'vitest'
import { createWorkspaceSession, seedFeatureFilm } from '@dreamloom/script-core'
import type { Editor } from '@tiptap/core'
import { Slice } from '@tiptap/pm/model'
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

/** Dispatch handleTextInput exactly like prosemirror-view does (first
 *  plugin returning non-undefined wins). */
function textInputVerdict(editor: Editor, from: number, text: string): boolean {
  return (
    editor.view.someProp('handleTextInput', (fn) =>
      fn(editor.view, from, from, text, undefined as never),
    ) ?? false
  )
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

describe('scene heading raw text is read-only', () => {
  it('handleTextInput swallows text inside a sceneHeading', async () => {
    const editor = createEditor()
    await nextTick()
    const heading = blockRange(editor, 'block_001')
    expect(textInputVerdict(editor, heading.to, 'X')).toBe(true)
    editor.destroy()
  })

  it('text input still works in prose blocks and in the character cue', async () => {
    const editor = createEditor()
    await nextTick()
    const action = blockRange(editor, 'block_002')
    expect(textInputVerdict(editor, action.to, 'X')).toBe(false)
    // The cue's raw text IS the character name — typing stays allowed there.
    const cue = blockRange(editor, 'block_003')
    expect(textInputVerdict(editor, cue.to, 'X')).toBe(false)
    editor.destroy()
  })

  it('handlePaste swallows pastes inside a sceneHeading', async () => {
    const editor = createEditor()
    await nextTick()
    const heading = blockRange(editor, 'block_001')
    editor.commands.setTextSelection(heading.to)
    const verdict =
      editor.view.someProp('handlePaste', (fn) =>
        fn(editor.view, new Event('paste') as ClipboardEvent, Slice.empty),
      ) ?? false
    expect(verdict).toBe(true)
    editor.destroy()
  })
})
