import { describe, expect, it } from 'vitest'
import { createWorkspaceSession, seedFeatureFilm } from '@dreamloom/screenplay-core'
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

function setCursorInBlock(editor: Editor, blockId: string): number {
  const pos = posOfBlock(editor, blockId)
  editor.commands.setTextSelection(pos + 1)
  return pos
}

describe('Tab 切换剧本元素类型', () => {
  it('converts a characterCue to action in place, keeping text and blockId', async () => {
    const editor = createEditor()
    await nextTick()

    setCursorInBlock(editor, 'block_003') // characterCue 林萧
    editor.commands.cycleBlockType()

    const node = blockById(editor, 'block_003')
    expect(node?.type.name).toBe('action')
    expect(node?.textContent).toBe('林萧')
    editor.destroy()
  })

  it('converts a transition to sceneHeading with fresh scene defaults', async () => {
    const editor = createEditor()
    await nextTick()

    editor.commands.insertContent({
      type: 'transition',
      attrs: { blockId: 'block_t1' },
      content: [{ type: 'text', text: '切至：' }],
    })
    setCursorInBlock(editor, 'block_t1')
    editor.commands.cycleBlockType()

    const node = blockById(editor, 'block_t1')
    expect(node?.type.name).toBe('sceneHeading')
    expect(node?.textContent).toBe('切至：')
    expect(node?.attrs.sceneId).toMatch(/^scene_/)
    expect(node?.attrs.intExt).toBe('INT')
    expect(node?.attrs.locationId).toBeNull()
    expect(node?.attrs.timeOfDay).toBe('')
    expect(node?.attrs.status).toBe('draft')
    editor.destroy()
  })

  it('converts a sceneHeading to action in place (scene removed)', async () => {
    const editor = createEditor()
    await nextTick()

    setCursorInBlock(editor, 'block_001') // sceneHeading
    editor.commands.cycleBlockType()

    const node = blockById(editor, 'block_001')
    expect(node?.type.name).toBe('action')
    expect(node?.textContent).toBe('内景. 旧货码头 - 夜')
    editor.destroy()
  })

  it('converts a note to action in place', async () => {
    const editor = createEditor()
    await nextTick()

    editor.commands.insertContent({
      type: 'note',
      attrs: { blockId: 'block_n1', visibility: 'normal' },
      content: [{ type: 'text', text: '备注' }],
    })
    setCursorInBlock(editor, 'block_n1')
    editor.commands.cycleBlockType()

    const node = blockById(editor, 'block_n1')
    expect(node?.type.name).toBe('action')
    expect(node?.textContent).toBe('备注')
    editor.destroy()
  })

  it('cycles parenthetical and dialogue into each other', async () => {
    const editor = createEditor()
    await nextTick()

    setCursorInBlock(editor, 'block_009') // parenthetical 低声
    editor.commands.cycleBlockType()
    expect(blockById(editor, 'block_009')?.type.name).toBe('dialogue')
    expect(blockById(editor, 'block_009')?.textContent).toBe('低声')

    setCursorInBlock(editor, 'block_010') // dialogue 再会。
    editor.commands.cycleBlockType()
    expect(blockById(editor, 'block_010')?.type.name).toBe('parenthetical')
    expect(blockById(editor, 'block_010')?.textContent).toBe('再会。')
    editor.destroy()
  })
})
