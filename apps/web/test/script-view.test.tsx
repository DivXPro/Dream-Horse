import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import { ScriptView } from '../src/views/ScriptView.js'
import { renderWithRuntime } from './helpers.js'

let capturedBlob: Blob | null = null
let clickedAnchor: { href: string; download: string } | null = null

beforeEach(() => {
  capturedBlob = null
  clickedAnchor = null
  URL.createObjectURL = vi.fn((blob: Blob) => {
    capturedBlob = blob
    return 'blob:mock'
  })
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    clickedAnchor = { href: this.href, download: this.download }
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

test('sub-nav switches between 剧本 editor and 分镜 storyboard', async () => {
  renderWithRuntime(<ScriptView />)
  // Default: script editor visible, storyboard not.
  expect(await screen.findByTestId('script-view')).toBeInTheDocument()
  expect(screen.queryByTestId('storyboard-view')).not.toBeInTheDocument()

  // Switch to 分镜.
  fireEvent.click(screen.getByRole('button', { name: '分镜' }))
  expect(await screen.findByTestId('storyboard-view')).toBeInTheDocument()

  // Switch back to 剧本.
  fireEvent.click(screen.getByRole('button', { name: '剧本' }))
  expect(screen.queryByTestId('storyboard-view')).not.toBeInTheDocument()
})

test('格式 panel only shows on the 剧本 sub-view', async () => {
  renderWithRuntime(<ScriptView />)
  // Default 剧本: the right info panel (格式 heading) is visible.
  expect(await screen.findByRole('heading', { name: '格式' })).toBeInTheDocument()

  // 分镜: panel hidden; back to 剧本: visible again.
  fireEvent.click(screen.getByRole('button', { name: '分镜' }))
  expect(await screen.findByTestId('storyboard-view')).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: '格式' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '剧本' }))
  expect(await screen.findByRole('heading', { name: '格式' })).toBeInTheDocument()
})

test('写作区渲染场次列表与格式切换，导出产生下载', async () => {
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByText('内景. 旧货码头 - 夜')).toBeInTheDocument() // fixture 场标
  // 场次侧栏大纲渲染
  expect(screen.getByTestId('script-outline-sidebar')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '亚洲' }))
  expect(screen.getByTestId('persistence-status')).toBeInTheDocument() // 保存状态仍在
  fireEvent.click(screen.getByRole('button', { name: '导出 .txt' }))
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
  expect(clickedAnchor).toEqual({ href: 'blob:mock', download: '暗河.txt' })
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsText(capturedBlob!)
  })
  // 导出在切换到亚洲格式之后，场标按亚洲格式渲染（旧货码头 夜 内）。
  expect(text).toContain('旧货码头')
})
