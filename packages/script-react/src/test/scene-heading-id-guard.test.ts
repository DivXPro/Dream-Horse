import { describe, expect, it } from 'vitest'
import { createDramaSession, seedFeatureFilm } from '@dreamloom/script-core'
import { NodeSelection } from '@tiptap/pm/state'
import { createParagraphNear } from '@tiptap/pm/commands'
import { createScriptEditor } from '../index.js'

const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

function firstTwo(editor: ReturnType<typeof createScriptEditor>): string[] {
  const out: string[] = []
  editor.state.doc.forEach((node) => {
    out.push(`${node.type.name}#${node.attrs.blockId ?? '∅'}`)
  })
  return out
}

describe('sceneHeading stable-id guard', () => {
  // createParagraphNear(base keymap Enter 在 NodeSelection 上的落点)用
  // defaultBlockAt 解析「默认块」——schema 里首个块类型是 sceneHeading 时会
  // 无 attrs 创建场次头(null id 同步进 Loro,严格导出即炸)。默认块必须是
  // 普通 action;残留的裸场次头由 heal 兜底补 id。
  it('createParagraphNear inserts a plain action, never an id-less sceneHeading', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    // Select the first top-level block (Escape-key NodeSelection equivalent).
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 0)))
    createParagraphNear(editor.state, (tr) => editor.view.dispatch(tr))
    await nextTick()

    const inserted = editor.state.doc.child(0)
    expect(inserted.type.name).toBe('action')

    // 绑定已把插入块同步进 Loro;严格导出不能再报错。
    expect(() => session.exportSnapshot()).not.toThrow()
    editor.destroy()
  })

  // 任一路径(如粘贴无 data-* 属性的场次头 HTML)塞进文档的裸 sceneHeading,
  // 都要在事务层面被补发稳定 id,而不是留给严格导出爆炸。
  it('heals an id-less sceneHeading already present in a multi-block document', async () => {
    const session = createDramaSession(seedFeatureFilm())
    const editor = createScriptEditor({
      session,
      episodeId: 'episode_001',
      format: 'hollywood',
      element: document.createElement('div'),
    })
    await nextTick()

    // Simulate the poison: a sceneHeading created without any attrs.
    editor.commands.insertContentAt(0, { type: 'sceneHeading' })
    await nextTick()

    const healed = editor.state.doc.child(0)
    expect(healed.type.name).toBe('sceneHeading')
    expect(typeof healed.attrs.blockId).toBe('string')
    expect(healed.attrs.blockId).not.toBe('')
    expect(typeof healed.attrs.sceneId).toBe('string')
    expect(healed.attrs.sceneId).not.toBe('')

    expect(() => session.exportSnapshot()).not.toThrow()
    editor.destroy()
  })
})
