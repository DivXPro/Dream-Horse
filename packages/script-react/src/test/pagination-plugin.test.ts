import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWorkspaceSession, seedFeatureFilm } from '@dreamloom/script-core'
import { createScriptEditor } from '../index.js'
import { scriptPaginationPluginKey } from '../pagination/pagination-plugin.js'
import type { Editor } from '@tiptap/core'

const editors: Editor[] = []
afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy())
})

const createEditor = () => {
  const editor = createScriptEditor({
    session: createWorkspaceSession(seedFeatureFilm()),
    episodeId: 'episode_001',
    format: 'hollywood',
    element: document.createElement('div'),
  })
  editors.push(editor)
  return editor
}

/** jsdom 无布局:给每个顶层块打桩递增高度。 */
function stubBlockHeights(editor: Editor, heights: number[]) {
  const children = Array.from(editor.view.dom.children) as HTMLElement[]
  let top = 0
  children.forEach((child, index) => {
    const height = heights[index] ?? 0
    const childTop = top // 闭包须捕获当前值,否则所有 getter 共享最终的 top
    Object.defineProperty(child, 'offsetTop', { configurable: true, get: () => childTop })
    Object.defineProperty(child, 'offsetHeight', { configurable: true, get: () => height })
    top += height
  })
}

describe('script pagination plugin', () => {
  it('applies no page-gap decorations while disabled', async () => {
    vi.useFakeTimers()
    const editor = createEditor()
    await vi.advanceTimersByTimeAsync(200)
    expect(editor.view.dom.querySelectorAll('.dl-page-gap')).toHaveLength(0)
    expect(scriptPaginationPluginKey.getState(editor.state)?.breaks).toEqual([])
    vi.useRealTimers()
  })

  it('inserts a page-gap widget at each break once enabled', async () => {
    vi.useFakeTimers()
    const editor = createEditor()
    await vi.advanceTimersByTimeAsync(0) // 等 Loro 同步填充文档
    const count = editor.state.doc.childCount
    // 每块 400px,页内容 864px → 每页两块,断点 = 2,4,6…
    stubBlockHeights(editor, Array.from({ length: count }, () => 400))
    editor.commands.setPaginationEnabled(true)
    await vi.advanceTimersByTimeAsync(200)
    const expectedBreaks = Math.floor(count / 2) - (count % 2 === 0 ? 1 : 0)
    const state = scriptPaginationPluginKey.getState(editor.state)
    expect(state?.breaks.length).toBe(expectedBreaks)
    expect(editor.view.dom.querySelectorAll('.dl-page-gap')).toHaveLength(expectedBreaks)
    expect(editor.view.dom.querySelector('.dl-page-number')?.textContent).toBe('2')
    vi.useRealTimers()
  })

  it('clears decorations when disabled again', async () => {
    vi.useFakeTimers()
    const editor = createEditor()
    await vi.advanceTimersByTimeAsync(0) // 等 Loro 同步填充文档
    stubBlockHeights(editor, Array.from({ length: editor.state.doc.childCount }, () => 400))
    editor.commands.setPaginationEnabled(true)
    await vi.advanceTimersByTimeAsync(200)
    editor.commands.setPaginationEnabled(false)
    await vi.advanceTimersByTimeAsync(200)
    expect(editor.view.dom.querySelectorAll('.dl-page-gap')).toHaveLength(0)
    vi.useRealTimers()
  })
})
