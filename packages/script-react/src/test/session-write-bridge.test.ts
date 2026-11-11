import { describe, expect, it } from 'vitest'
import {
  createDramaSession,
  createScene,
  deleteBlock,
  seedFeatureFilm,
  updateBlockText,
} from '@dreamloom/script-core'
import type { BlockId } from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function editorBlockText(
  editor: ReturnType<typeof createScriptEditor>,
  blockId: string,
): string | undefined {
  let found: string | undefined
  editor.state.doc.descendants((node) => {
    if (node.attrs.blockId === blockId) {
      found = node.textContent
      return false
    }
    return true
  })
  return found
}

function editorHasScene(
  editor: ReturnType<typeof createScriptEditor>,
  sceneId: string,
): boolean {
  let found = false
  editor.state.doc.forEach((node) => {
    if (node.type.name === 'sceneHeading' && node.attrs.sceneId === sceneId) found = true
  })
  return found
}

describe('session-write bridge', () => {
  // agent 客户端工具(create_scene / append_blocks / update_block /
  // delete_block / move_block)统一走 DramaSession.transaction(origin='local')
  // 直写 Loro,绕过了挂载中的 PM 编辑器。loro-prosemirror 的 Loro→PM 重建
  // 只响应「非本地来源或 undo」事件,这类写入被绑定层忽略:侧栏投影(直接读
  // Loro)会更新,已挂载的正文编辑器却停留在旧内容——极端情况下正文全空,
  // 刷新页面(init 全量重建)才恢复,正是「有时候侧栏有场次、正文不显示」。
  it('session-side createScene reaches the mounted editor', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    const result = createScene(session, {
      episodeId: 'episode_001',
      heading: { intExt: 'INT', timeOfDay: '夜', text: '内. 新场景 - 夜' },
    })
    if (!result.ok) throw new Error(`createScene failed: ${result.code}`)
    await nextTick()

    expect(editorHasScene(editor, result.value)).toBe(true)
    editor.destroy()
  })

  it('session-side updateBlockText/deleteBlock reach the mounted editor', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    updateBlockText(session, { blockId: 'block_002' as BlockId, text: '雨夜，林萧提着灯穿过码头。' })
    await nextTick()
    expect(editorBlockText(editor, 'block_002')).toBe('雨夜，林萧提着灯穿过码头。')

    deleteBlock(session, 'block_002' as BlockId)
    await nextTick()
    expect(editorBlockText(editor, 'block_002')).toBeUndefined()
    expect(() => session.exportSnapshot()).not.toThrow()
    editor.destroy()
  })

  // 桥接重建必须只认 session 侧写入;PM 自己的编辑经绑定回写 Loro
  // (origin='loroSyncPlugin'),若被当成外部写入回灌会自我循环(每次击键
  // 全量重建)。这里连续做 PM 编辑并观察文档不被重建循环污染。
  it('PM-side edits do not trigger a rebuild loop', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()
    const before = editor.state.doc.childCount

    editor.commands.insertContentAt(1, '在开头敲入文字')
    await nextTick()
    editor.commands.insertContentAt(1, '再敲一行')
    await nextTick()

    // 没有 rebuild 循环:文档块数稳定、内容落进了 Loro。
    expect(editor.state.doc.childCount).toBe(before)
    expect(session.exportSnapshot().episodes['episode_001']).toBeDefined()
    editor.destroy()
  })
})
