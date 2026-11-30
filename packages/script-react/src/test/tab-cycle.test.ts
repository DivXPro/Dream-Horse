import { describe, expect, it } from 'vitest'
import {
  createEpisode,
  createDramaSession,
  seedFeatureFilm,
  setSceneOmitted,
} from '@dreamloom/script-core'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { createScriptEditor } from '../index.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function createEditor() {
  const session = createDramaSession(seedFeatureFilm())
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

  it('continues cycling a non-empty action instead of inserting a new block', async () => {
    const editor = createEditor()
    await nextTick()

    const childCountBefore = editor.state.doc.childCount
    setCursorInBlock(editor, 'block_003') // characterCue 林萧
    editor.commands.cycleBlockType()
    expect(blockById(editor, 'block_003')?.type.name).toBe('action')
    expect(blockById(editor, 'block_003')?.textContent).toBe('林萧')

    // 这个 action 是 Tab 循环的中间态，不是用户停下来的普通动作行；继续
    // Tab 应原地转成 transition，而不是像普通有内容 action 那样开新行。
    editor.commands.cycleBlockType()
    await nextTick()

    expect(editor.state.doc.childCount).toBe(childCountBefore)
    const node = blockById(editor, 'block_003')
    expect(node?.type.name).toBe('transition')
    expect(node?.textContent).toBe('林萧')
    editor.destroy()
  })

  it('keeps normal action insertion when the cycle memory belongs to another block', async () => {
    const editor = createEditor()
    await nextTick()

    setCursorInBlock(editor, 'block_003') // characterCue 林萧
    editor.commands.cycleBlockType()
    expect(blockById(editor, 'block_003')?.type.name).toBe('action')

    const childCountBefore = editor.state.doc.childCount
    setCursorInBlock(editor, 'block_002') // 普通 action，有文本
    editor.commands.cycleBlockType()

    expect(editor.state.doc.childCount).toBe(childCountBefore + 1)
    expect(blockById(editor, 'block_002')?.type.name).toBe('action')
    expect(blockById(editor, 'block_002')?.textContent).toBe(
      '雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。',
    )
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
    expect(node?.attrs.setId).toBeNull()
    expect(node?.attrs.timeOfDay).toBe('')
    expect(node?.attrs.omitted).toBe(false)
    editor.destroy()
  })

  it('converting a blockId-less block (paste/drop) to sceneHeading mints a fresh blockId', async () => {
    // 粘贴/拖入产生的块不带 attrs,schema 默认 blockId=null;直接透传会产出
    // 缺稳定 id 的 sceneHeading(线上事故同款:导出时当场炸)。
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    editor.commands.insertContentAt(0, {
      type: 'transition',
      content: [{ type: 'text', text: '切至：' }],
    })
    await nextTick()
    editor.commands.setTextSelection(1)
    editor.commands.cycleBlockType() // transition → sceneHeading
    await nextTick()

    const node = editor.state.doc.child(0)
    expect(node.type.name).toBe('sceneHeading')
    expect(node.attrs.blockId).toMatch(/^block_[a-z0-9]{12}$/)
    expect(node.attrs.sceneId).toMatch(/^scene_[a-z0-9]{12}$/)
    // 回归锚点:这种块曾让 exportSnapshot(持久化第一步)直接抛错。
    expect(() => session.exportSnapshot()).not.toThrow()
    editor.destroy()
  })

  it('converts a sceneHeading to action in place, dropping the derived text (scene removed)', async () => {
    const editor = createEditor()
    await nextTick()

    setCursorInBlock(editor, 'block_001') // sceneHeading
    editor.commands.cycleBlockType()

    const node = blockById(editor, 'block_001')
    expect(node?.type.name).toBe('action')
    // The heading text is a derived rendering of the structured fields — it
    // does not become plain action text.
    expect(node?.textContent).toBe('')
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

  it('inserts an empty action below a non-empty action and moves the cursor into it', async () => {
    const editor = createEditor()
    await nextTick()

    const childCountBefore = editor.state.doc.childCount
    setCursorInBlock(editor, 'block_002') // action，有文本
    editor.commands.cycleBlockType()

    expect(editor.state.doc.childCount).toBe(childCountBefore + 1)

    const json = editor.getJSON()
    const idx = json.content?.findIndex((b) => b.attrs?.blockId === 'block_002') ?? -1
    expect(json.content?.[idx]?.type).toBe('action')
    const inserted = json.content?.[idx + 1]
    expect(inserted?.type).toBe('action')
    expect(inserted?.content).toBeUndefined() // 空块
    expect(inserted?.attrs?.blockId).toBeTruthy()
    expect(inserted?.attrs?.blockId).not.toBe('block_002')

    // 光标在新块内
    const { $from } = editor.state.selection
    expect($from.node(1).attrs.blockId).toBe(inserted?.attrs?.blockId)

    // 原行内容不变
    expect(blockById(editor, 'block_002')?.textContent).toBe(
      '雨水顺着铁皮屋顶滴落，昏黄的灯泡下堆满旧货。',
    )
    editor.destroy()
  })

  it('converts an empty action to characterCue when wn is empty', async () => {
    const editor = createEditor()
    await nextTick()

    editor.commands.insertContent({ type: 'action', attrs: { blockId: 'block_a1' } })
    setCursorInBlock(editor, 'block_a1')
    editor.commands.cycleBlockType()

    const node = blockById(editor, 'block_a1')
    expect(node?.type.name).toBe('characterCue')
    expect(node?.attrs.characterId).toBeNull()
    editor.destroy()
  })

  it('converts an empty action to transition right after a characterCue became action (wn memory)', async () => {
    const editor = createEditor()
    await nextTick()

    // characterCue 林萧 → action（写入 wn='characterCue'）
    setCursorInBlock(editor, 'block_003')
    editor.commands.cycleBlockType()
    expect(blockById(editor, 'block_003')?.type.name).toBe('action')

    // 清空该块文本
    const pos = posOfBlock(editor, 'block_003')
    const size = blockById(editor, 'block_003')?.content.size ?? 0
    editor
      .chain()
      .setTextSelection({ from: pos + 1, to: pos + 1 + size })
      .deleteSelection()
      .run()
    expect(blockById(editor, 'block_003')?.content.size).toBe(0)

    // 空 action 按 Tab → transition（wn 记忆）
    setCursorInBlock(editor, 'block_003')
    editor.commands.cycleBlockType()
    expect(blockById(editor, 'block_003')?.type.name).toBe('transition')
    editor.destroy()
  })

  it('converts an empty action to characterCue right after a sceneHeading became action', async () => {
    const editor = createEditor()
    await nextTick()

    // sceneHeading → action（wn='sceneHeading'，非 characterCue）
    setCursorInBlock(editor, 'block_001')
    editor.commands.cycleBlockType()
    expect(blockById(editor, 'block_001')?.type.name).toBe('action')

    // 清空该块文本
    const pos = posOfBlock(editor, 'block_001')
    const size = blockById(editor, 'block_001')?.content.size ?? 0
    editor
      .chain()
      .setTextSelection({ from: pos + 1, to: pos + 1 + size })
      .deleteSelection()
      .run()

    setCursorInBlock(editor, 'block_001')
    editor.commands.cycleBlockType()
    expect(blockById(editor, 'block_001')?.type.name).toBe('characterCue')
    editor.destroy()
  })

  it('binds the Tab key to cycleBlockType', async () => {
    const editor = createEditor()
    await nextTick()

    setCursorInBlock(editor, 'block_009') // parenthetical
    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
    )

    expect(blockById(editor, 'block_009')?.type.name).toBe('dialogue')
    editor.destroy()
  })
})

describe('Backspace 删除整块', () => {
  it('deletes an empty leading prose block and puts the caret in the next block', async () => {
    const editor = createEditor()
    await nextTick()

    editor.commands.insertContentAt(0, {
      type: 'action',
      attrs: { blockId: 'block_leading_empty' },
    })
    await nextTick()
    expect(editor.state.doc.firstChild?.attrs.blockId).toBe('block_leading_empty')

    setCursorInBlock(editor, 'block_leading_empty')
    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }),
    )
    await nextTick()

    expect(blockById(editor, 'block_leading_empty')).toBeNull()
    expect(editor.state.doc.firstChild?.type.name).toBe('sceneHeading')
    expect(editor.state.selection.$from.before(1)).toBe(0)
    editor.destroy()
  })

  it('keeps the single required empty block and its blockId on Backspace', async () => {
    const session = createDramaSession()
    const episodeId = createEpisode(session, { title: '空剧本' })
    const editor = createScriptEditor({
      session,
      episodeId,
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    editor.commands.selectAll()
    editor.commands.deleteSelection()
    await nextTick()
    const fallback = editor.state.doc.firstChild!
    expect(fallback.type.name).toBe('action')
    expect(editor.state.doc.childCount).toBe(1)

    setCursorInBlock(editor, fallback.attrs.blockId as string)
    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }),
    )
    await nextTick()

    expect(editor.state.doc.childCount).toBe(1)
    expect(editor.state.doc.firstChild?.attrs.blockId).toBe(fallback.attrs.blockId)
    editor.destroy()
  })

  it('deletes the whole heading block when the caret is inside it, and undo restores it', async () => {
    const editor = createEditor()
    await nextTick()

    setCursorInBlock(editor, 'block_001') // sceneHeading 内. 旧货码头 - 夜
    editor.commands.deleteStructuredBlockAtCaret()

    expect(blockById(editor, 'block_001')).toBeNull()
    // The following content moved up: the first block is now the action.
    expect(editor.state.doc.firstChild?.type.name).toBe('action')

    editor.commands.undo()
    expect(blockById(editor, 'block_001')?.type.name).toBe('sceneHeading')
    expect(editor.state.doc.firstChild?.type.name).toBe('sceneHeading')
    editor.destroy()
  })

  it('does not expose an invalid snapshot while deleting the only omitted heading', async () => {
    const session = createDramaSession()
    const episodeId = createEpisode(session, { title: '空剧本' })
    const heading = session.getEpisodeBlocks(episodeId)[0]
    if (heading?.type !== 'sceneHeading') throw new Error('missing initial scene heading')
    setSceneOmitted(session, { sceneId: heading.sceneId, omitted: true })
    const editor = createScriptEditor({
      session,
      episodeId,
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    const action = editor.state.doc.child(1)
    editor.view.dispatch(editor.state.tr.delete(action.nodeSize, action.nodeSize * 2))
    await nextTick()
    expect(editor.state.doc.childCount).toBe(1)

    const exportErrors: unknown[] = []
    const unsubscribe = session.subscribe(() => {
      try {
        session.exportSnapshot()
      } catch (error) {
        exportErrors.push(error)
      }
    })
    const headingId = editor.state.doc.firstChild!.attrs.blockId as string
    setCursorInBlock(editor, headingId)
    editor.commands.deleteStructuredBlockAtCaret()
    await nextTick()

    expect(exportErrors).toEqual([])
    expect(editor.state.doc.firstChild?.type.name).toBe('action')
    expect(() => session.exportSnapshot()).not.toThrow()
    unsubscribe()
    editor.destroy()
  })

  it('deletes the whole character cue block when the caret is inside it', async () => {
    const editor = createEditor()
    await nextTick()

    setCursorInBlock(editor, 'block_003') // characterCue 林萧
    editor.commands.deleteStructuredBlockAtCaret()

    expect(blockById(editor, 'block_003')).toBeNull()

    editor.commands.undo()
    expect(blockById(editor, 'block_003')?.type.name).toBe('characterCue')
    editor.destroy()
  })

  it('binds the Backspace key to deleteStructuredBlockAtCaret', async () => {
    const editor = createEditor()
    await nextTick()

    setCursorInBlock(editor, 'block_001')
    editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }),
    )

    expect(blockById(editor, 'block_001')).toBeNull()
    editor.destroy()
  })

  it('leaves other blocks untouched', async () => {
    const editor = createEditor()
    await nextTick()

    setCursorInBlock(editor, 'block_002') // action 雨水顺着…
    const before = blockById(editor, 'block_002')?.textContent
    const handled = editor.commands.deleteStructuredBlockAtCaret()

    expect(handled).toBe(false)
    expect(blockById(editor, 'block_002')?.textContent).toBe(before)
    editor.destroy()
  })

  it('deleting the final block leaves one empty action with a fresh blockId', async () => {
    const session = createDramaSession()
    const episodeId = createEpisode(session, { title: '空剧本' })
    const editor = createScriptEditor({
      session,
      episodeId,
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    const headingId = editor.state.doc.child(0).attrs.blockId as string
    const actionId = editor.state.doc.child(1).attrs.blockId as string
    editor.commands.selectAll()
    editor.commands.deleteSelection()
    await nextTick()

    expect(editor.state.doc.childCount).toBe(1)
    const fallback = editor.state.doc.firstChild!
    expect(fallback.type.name).toBe('action')
    expect(fallback.textContent).toBe('')
    expect(fallback.attrs.blockId).toMatch(/^block_[a-z0-9]{12}$/)
    expect(fallback.attrs.blockId).not.toBe(actionId)
    expect(session.exportSnapshot().episodes[episodeId]?.blocks).toEqual([
      { type: 'action', blockId: fallback.attrs.blockId, text: '' },
    ])

    editor.commands.undo()
    await nextTick()
    expect(editor.state.doc.childCount).toBe(2)
    expect(editor.state.doc.child(0).type.name).toBe('sceneHeading')
    expect(editor.state.doc.child(0).attrs.blockId).toBe(headingId)
    expect(editor.state.doc.child(1).type.name).toBe('action')
    expect(editor.state.doc.child(1).attrs.blockId).toBe(actionId)
    editor.destroy()
  })
})
