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

const paginationStorage = (editor: Editor) =>
  (editor.storage as Record<string, unknown>).scriptPagination as {
    enabled: boolean
    heights: number[]
    heightCache: Map<unknown, number>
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

  it('does not measure at all while disabled (normal mode untouched)', async () => {
    vi.useFakeTimers()
    const editor = createEditor()
    await vi.advanceTimersByTimeAsync(0)
    stubBlockHeights(editor, Array.from({ length: editor.state.doc.childCount }, () => 400))
    // 编辑触发 view.update;disabled 时 schedule 必须 no-op。
    editor.commands.insertAction()
    await vi.advanceTimersByTimeAsync(400)
    expect(paginationStorage(editor).heights).toEqual([])
    expect(paginationStorage(editor).heightCache.size).toBe(0)
    expect(editor.view.dom.querySelectorAll('.dl-page-gap')).toHaveLength(0)
    vi.useRealTimers()
  })

  it('does not flip enabled on a dry run (editor.can)', () => {
    const editor = createEditor()
    expect(editor.can().setPaginationEnabled(true)).toBe(true)
    expect(paginationStorage(editor).enabled).toBe(false)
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
    // 每个顶层块都进了按节点引用的高度缓存
    expect(paginationStorage(editor).heightCache.size).toBe(count)
    vi.useRealTimers()
  })

  it('keeps breaks stable on a second measure pass (gap widgets never counted)', async () => {
    vi.useFakeTimers()
    const editor = createEditor()
    await vi.advanceTimersByTimeAsync(0)
    const count = editor.state.doc.childCount
    stubBlockHeights(editor, Array.from({ length: count }, () => 400))
    editor.commands.setPaginationEnabled(true)
    await vi.advanceTimersByTimeAsync(200)
    const breaksAfterEnable = scriptPaginationPluginKey.getState(editor.state)?.breaks
    const gapsAfterEnable = editor.view.dom.querySelectorAll('.dl-page-gap').length
    expect(gapsAfterEnable).toBeGreaterThan(0)
    // 触发第二轮测量:此时 .dl-page-gap 已是 view.dom 的子节点,绝不能计入高度。
    editor.view.dispatch(editor.state.tr)
    await vi.advanceTimersByTimeAsync(400)
    expect(scriptPaginationPluginKey.getState(editor.state)?.breaks).toEqual(breaksAfterEnable)
    expect(editor.view.dom.querySelectorAll('.dl-page-gap')).toHaveLength(gapsAfterEnable)
    expect(paginationStorage(editor).heights).toEqual(Array.from({ length: count }, () => 400))
    vi.useRealTimers()
  })

  it('re-measures only changed blocks via the per-node cache', async () => {
    vi.useFakeTimers()
    const editor = createEditor()
    await vi.advanceTimersByTimeAsync(0)
    const count = editor.state.doc.childCount
    stubBlockHeights(editor, Array.from({ length: count }, () => 400))
    editor.commands.setPaginationEnabled(true)
    await vi.advanceTimersByTimeAsync(200)
    const cachedNodes = Array.from(paginationStorage(editor).heightCache.keys())
    expect(cachedNodes).toHaveLength(count)
    // 文档无变化时再来一轮:全部命中缓存, heights 不变、不再 dispatch。
    editor.view.dispatch(editor.state.tr)
    await vi.advanceTimersByTimeAsync(400)
    expect(Array.from(paginationStorage(editor).heightCache.keys())).toEqual(cachedNodes)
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
