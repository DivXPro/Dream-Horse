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

function blocks(editor: Editor): PMNode[] {
  const out: PMNode[] = []
  editor.state.doc.forEach((node) => out.push(node))
  return out
}

/** Place the caret at the end of the first block of `type`; returns its index. */
function caretInto(editor: Editor, type: string): number {
  const all = blocks(editor)
  const index = all.findIndex((node) => node.type.name === type)
  if (index === -1) throw new Error(`no block of type ${type}`)
  let pos = 0
  editor.state.doc.forEach((node, offset) => {
    if (node === all[index]) pos = offset
  })
  editor.commands.setTextSelection(pos + all[index]!.nodeSize - 1)
  return index
}

describe('Enter 新增「下一块」', () => {
  it('sceneHeading → new action below, heading untouched', async () => {
    const editor = createEditor()
    await nextTick()
    const index = caretInto(editor, 'sceneHeading')
    const heading = blocks(editor)[index]!
    const before = blocks(editor).length

    editor.commands.insertNextBlock()
    await nextTick()

    const all = blocks(editor)
    expect(all.length).toBe(before + 1)
    // The heading is NOT split: same sceneId, same text.
    expect(all[index]!.attrs.sceneId).toBe(heading.attrs.sceneId)
    expect(all[index]!.textContent).toBe(heading.textContent)
    const inserted = all[index + 1]!
    expect(inserted.type.name).toBe('action')
    expect(inserted.textContent).toBe('')
    // The caret sits inside the new block.
    expect(editor.state.selection.$from.parent.attrs.blockId).toBe(inserted.attrs.blockId)
    editor.destroy()
  })

  it('dialogue → new blank characterCue below', async () => {
    const editor = createEditor()
    await nextTick()
    const index = caretInto(editor, 'dialogue')

    editor.commands.insertNextBlock()
    await nextTick()

    const inserted = blocks(editor)[index + 1]!
    expect(inserted.type.name).toBe('characterCue')
    expect(inserted.attrs.characterId).toBeNull()
    expect(inserted.textContent).toBe('')
    editor.destroy()
  })

  it('characterCue → new dialogue below', async () => {
    const editor = createEditor()
    await nextTick()
    const index = caretInto(editor, 'characterCue')

    editor.commands.insertNextBlock()
    await nextTick()

    const inserted = blocks(editor)[index + 1]!
    expect(inserted.type.name).toBe('dialogue')
    expect(inserted.textContent).toBe('')
    editor.destroy()
  })

  it('transition → new sceneHeading with a fresh sceneId', async () => {
    const editor = createEditor()
    await nextTick()
    // Append a transition block at the end of the document.
    editor.commands.insertContentAt(editor.state.doc.content.size, {
      type: 'transition',
      attrs: { blockId: 'block_transition' },
      content: [{ type: 'text', text: '切至：' }],
    })
    await nextTick()
    const index = caretInto(editor, 'transition')
    const sceneIds = blocks(editor)
      .filter((node) => node.type.name === 'sceneHeading')
      .map((node) => node.attrs.sceneId as string)

    editor.commands.insertNextBlock()
    await nextTick()

    const inserted = blocks(editor)[index + 1]!
    expect(inserted.type.name).toBe('sceneHeading')
    expect(inserted.attrs.sceneId).toMatch(/^scene_/)
    expect(sceneIds).not.toContain(inserted.attrs.sceneId)
    expect(inserted.textContent).toBe('')
    editor.destroy()
  })

  it('action → new action below without splitting the text', async () => {
    const editor = createEditor()
    await nextTick()
    const index = caretInto(editor, 'action')
    const text = blocks(editor)[index]!.textContent

    editor.commands.insertNextBlock()
    await nextTick()

    const all = blocks(editor)
    expect(all[index]!.textContent).toBe(text)
    expect(all[index + 1]!.type.name).toBe('action')
    expect(all[index + 1]!.textContent).toBe('')
    editor.destroy()
  })

  it('binds the Enter key to insertNextBlock', async () => {
    const editor = createEditor()
    await nextTick()
    const index = caretInto(editor, 'sceneHeading')

    editor.view.someProp('handleKeyDown', (fn) =>
      fn(
        editor.view,
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      ),
    )
    await nextTick()

    expect(blocks(editor)[index + 1]!.type.name).toBe('action')
    editor.destroy()
  })
})
