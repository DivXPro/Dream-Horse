import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { ScriptView } from './ScriptView.js'
import { createTestRuntime, renderWithRuntime } from '../../test/helpers.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AgentClientConfig } from '../agent/api.js'

/** Same runtime, plus an agent so the history hooks actually hit the API. */
function renderWithAgent(fetchFn: typeof fetch) {
  const agent: AgentClientConfig = { baseUrl: '/api', dramaId: 'dreamloom', fetchFn }
  const runtime = { ...createTestRuntime(), agent }
  return render(
    <AppRuntimeContext.Provider value={runtime}>
      <ScriptView />
    </AppRuntimeContext.Provider>,
  )
}

const batch = {
  id: 'b1',
  episodeId: 'ep1',
  source: 'manual' as const,
  instruction: null,
  agentMessageId: null,
  toolName: null,
  revertOf: null,
  baseVersion: 'v0',
  version: 'v1',
  complete: true,
  startedAt: Date.UTC(2026, 0, 1, 10, 0),
  finishedAt: Date.UTC(2026, 0, 1, 10, 1),
  blockCount: 1,
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

beforeEach(() => {
  location.hash = '#/dramas/dreamloom'
})

test('剧本初始只显示固定工具条，信息面板处于关闭状态', () => {
  renderWithRuntime(<ScriptView />)

  expect(screen.getByTestId('script-right-toolbar')).toBeInTheDocument()
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'closed')
  expect(screen.getByTestId('script-right-action-info')).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByTestId('script-right-action-notes')).toHaveAttribute('aria-expanded', 'false')
})

test('剧本快捷操作药丸使用与顶部 Panel 一致的表面色', () => {
  renderWithRuntime(<ScriptView />)

  expect(screen.getByTestId('script-right-toolbar')).toHaveClass('bg-sidebar')
  expect(screen.getByTestId('script-right-toolbar')).not.toHaveClass('bg-background/95')
})

test('信息和便签共用右栏，再次点击当前入口会收起', () => {
  renderWithRuntime(<ScriptView />)
  const info = screen.getByTestId('script-right-action-info')
  const comments = screen.getByTestId('script-right-action-notes')

  fireEvent.click(info)
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'open')
  expect(info).toHaveAttribute('aria-expanded', 'true')
  expect(info.querySelector('[data-icon="b"] svg')).toHaveClass('lucide-x')
  expect(info).toHaveClass('bg-muted')
  expect(screen.getByText('剧本数据')).toBeInTheDocument()

  fireEvent.click(comments)
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'open')
  expect(info).toHaveAttribute('aria-expanded', 'false')
  expect(info.querySelector('[data-icon="a"] svg')).toHaveClass('lucide-info')
  expect(comments).toHaveAttribute('aria-expanded', 'true')
  expect(comments.querySelector('[data-icon="b"] svg')).toHaveClass('lucide-x')
  expect(comments).toHaveClass('bg-muted')
  expect(screen.getByTestId('script-notes-panel-content')).toBeInTheDocument()

  fireEvent.click(comments)
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'closed')
  expect(comments).toHaveAttribute('aria-expanded', 'false')
  expect(comments.querySelector('[data-icon="a"] svg')).toHaveClass('lucide-clipboard-pen')
  expect(comments).not.toHaveClass('bg-muted')
})

test('分享功能未实现，按钮置灰不可点', () => {
  renderWithRuntime(<ScriptView />)

  const share = screen.getByTestId('script-right-action-share')
  expect(share).toBeDisabled()
  fireEvent.click(share)
  // 点击不展开任何内容,也不影响右栏。
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'closed')
})

test('信息与便签开关互不影响', () => {
  renderWithRuntime(<ScriptView />)

  fireEvent.click(screen.getByTestId('script-right-action-info'))
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'open')
  expect(screen.getByTestId('script-right-action-info')).toHaveAttribute('aria-expanded', 'true')

  fireEvent.click(screen.getByTestId('script-right-action-notes'))
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'open')
  expect(screen.getByTestId('script-right-action-info')).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByTestId('script-right-action-notes')).toHaveAttribute('aria-expanded', 'true')
})

test('开关右栏不会重挂载工具条，Escape 会关闭当前展开内容', () => {
  renderWithRuntime(<ScriptView />)
  const toolbar = screen.getByTestId('script-right-toolbar')

  fireEvent.click(screen.getByTestId('script-right-action-info'))
  expect(screen.getByTestId('script-right-toolbar')).toBe(toolbar)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'closed')
})

test('历史 tab 把中间区换成只读预览，返回按钮回到编辑', () => {
  const { container } = renderWithRuntime(<ScriptView />)
  expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'true')

  fireEvent.click(screen.getByTestId('script-right-action-history'))
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'open')
  expect(screen.getByTestId('dl-history-panel')).toBeInTheDocument()
  expect(screen.getByTestId('script-history-preview')).toBeInTheDocument()
  expect(screen.getByText('历史版本')).toBeInTheDocument()
  // lease={null} 让预览只读:同一个编辑器在历史 tab 里不可写。
  expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'false')

  fireEvent.click(screen.getByTestId('script-history-preview-back'))
  expect(screen.queryByTestId('script-history-preview')).not.toBeInTheDocument()
  expect(screen.getByTestId('script-right-action-info')).toHaveAttribute('aria-expanded', 'true')
  expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'true')
})

test('收起历史面板会退出历史模式，中间区回到实时文档', () => {
  const { container } = renderWithRuntime(<ScriptView />)
  const history = screen.getByTestId('script-right-action-history')

  fireEvent.click(history)
  expect(screen.getByTestId('script-history-preview')).toBeInTheDocument()

  // 再点一次收起:历史开关不能自称已收起而中间区还停在历史预览。
  fireEvent.click(history)
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'closed')
  expect(history).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('inert')
  expect(screen.queryByTestId('script-history-preview')).not.toBeInTheDocument()
  expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'true')
})

test('Escape 收起历史面板同样退出历史模式', () => {
  renderWithRuntime(<ScriptView />)
  fireEvent.click(screen.getByTestId('script-right-action-history'))
  expect(screen.getByTestId('script-history-preview')).toBeInTheDocument()

  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByTestId('script-history-preview')).not.toBeInTheDocument()
  expect(screen.getByTestId('script-right-action-history')).toHaveAttribute('aria-expanded', 'false')
})

test('重建失败时显示错误行，而不是把实时草稿当成历史版本', async () => {
  const fetchFn = vi.fn<typeof fetch>(async (input) =>
    String(input).includes('/history/events')
      ? new Response('boom', { status: 500 })
      : json({ batches: [batch] }),
  )
  const { container } = renderWithAgent(fetchFn)

  fireEvent.click(screen.getByTestId('script-right-action-history'))
  const version = await screen.findByTestId('dl-history-version')
  fireEvent.click(version)

  expect(await screen.findByTestId('script-history-preview-error')).toBeInTheDocument()
  // 选了桶就不能回落到实时文档(否则会被当成历史版本,还能写回实时会话)。
  await waitFor(() => expect(container.querySelector('.ProseMirror')).toBeNull())
  expect(screen.queryByTestId('script-history-preview-loading')).not.toBeInTheDocument()
})
