import '@testing-library/jest-dom/vitest'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import { ScriptView } from './ScriptView.js'
import { renderWithRuntime } from '../../test/helpers.js'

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

test('分享在工具条内向左展开，不打开信息侧栏', () => {
  renderWithRuntime(<ScriptView />)

  fireEvent.click(screen.getByTestId('script-right-action-share'))

  expect(screen.getByTestId('script-share-content')).toBeInTheDocument()
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'closed')
  expect(screen.getByTestId('script-right-action-share')).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByTestId('script-right-action-share')).toHaveClass('bg-muted')
  expect(screen.getByTestId('script-right-action-share').querySelector('svg')).toHaveClass('lucide-x')
  fireEvent.click(screen.getByRole('button', { name: '关闭分享' }))
  // 分享内容始终挂载做尺寸动画,折叠态以 inert 退出交互。
  expect(screen.getByTestId('script-share-content')).toHaveAttribute('inert')
})

test('分享与信息、便签开关互不影响', () => {
  renderWithRuntime(<ScriptView />)
  const share = screen.getByTestId('script-right-action-share')

  fireEvent.click(screen.getByTestId('script-right-action-info'))
  fireEvent.click(share)
  expect(share).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'open')
  expect(screen.getByTestId('script-right-action-info')).toHaveAttribute('aria-expanded', 'true')

  fireEvent.click(screen.getByTestId('script-right-action-notes'))
  expect(share).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByTestId('script-share-content')).toBeInTheDocument()
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'open')
  expect(screen.getByTestId('script-right-action-notes')).toHaveAttribute('aria-expanded', 'true')

  fireEvent.click(share)
  expect(share).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'open')
  expect(screen.getByTestId('script-right-action-notes')).toHaveAttribute('aria-expanded', 'true')
})

test('开关右栏不会重挂载工具条，Escape 会关闭当前展开内容', () => {
  renderWithRuntime(<ScriptView />)
  const toolbar = screen.getByTestId('script-right-toolbar')

  fireEvent.click(screen.getByTestId('script-right-action-info'))
  expect(screen.getByTestId('script-right-toolbar')).toBe(toolbar)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'closed')

  fireEvent.click(screen.getByTestId('script-right-action-share'))
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.getByTestId('script-share-content')).toHaveAttribute('inert')
})
