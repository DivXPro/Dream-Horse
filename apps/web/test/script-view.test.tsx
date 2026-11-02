import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import { ScriptView } from '../src/views/ScriptView.js'
import { renderWithRuntime } from './helpers.js'

let capturedBlob: Blob | null = null
let clickedAnchor: { href: string; download: string } | null = null

beforeEach(() => {
  location.hash = '#/dramas/dreamloom'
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

test('新建集使用无边框的图标按钮', async () => {
  renderWithRuntime(<ScriptView />)
  const button = await screen.findByRole('button', { name: '新建集' })

  expect(button).toHaveClass('size-7', 'border-transparent', 'hover:bg-muted')
  expect(button).not.toHaveClass('border-border', 'bg-background')
})

test('剧集标题使用淡色且下方没有分隔线', async () => {
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByTestId('script-view')).toBeInTheDocument()

  const heading = screen.queryByRole('heading', { name: '剧集', level: 1 })
  expect(heading).not.toBeNull()
  expect(heading).toHaveClass('text-muted-foreground')
  expect(heading?.parentElement).not.toHaveClass('border-b')
})

test('场次列表带固定的淡色标题', async () => {
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByTestId('script-view')).toBeInTheDocument()

  const heading = screen.queryByRole('heading', { name: '场次', level: 2 })
  expect(heading).not.toBeNull()
  expect(heading).toHaveClass('text-muted-foreground')
  expect(heading?.parentElement).toHaveAttribute('data-testid', 'script-outline-sidebar')
  expect(heading?.nextElementSibling).toHaveClass('overflow-auto')
})

test('剧集列表选中与未选中项使用相同文字样式', async () => {
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByTestId('episode-switcher')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '新建集' }))

  const selected = await screen.findByRole('button', { name: '第 2 集', current: 'page' })
  const unselected = screen.getByRole('button', { name: '暗河' })
  expect(selected).toHaveClass('font-medium', 'text-accent-foreground')
  expect(unselected).toHaveClass('font-medium', 'text-accent-foreground')
  expect(unselected.className).toBe(selected.className)
})

test('sub-nav switches between 剧本 editor and 分镜 storyboard', async () => {
  renderWithRuntime(<ScriptView />)
  // Default: script editor visible, storyboard not.
  expect(await screen.findByTestId('script-view')).toBeInTheDocument()
  expect(screen.queryByTestId('storyboard-view')).not.toBeInTheDocument()

  // 切换器住在左侧栏(剧集/场次 sidebar)里,不在剧本区头部。
  const nav = screen.getByRole('navigation', { name: '写作模式' })
  expect(nav.closest('aside')).not.toBeNull()

  // Switch to 分镜: the route carries the sub-view.
  fireEvent.click(screen.getByRole('tab', { name: '分镜' }))
  expect(await screen.findByTestId('storyboard-view')).toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/board')

  // Switch back to 剧本.
  fireEvent.click(screen.getByRole('tab', { name: '剧本' }))
  expect(screen.queryByTestId('storyboard-view')).not.toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/episodes/episode_001')
})

test('a storyboard deep link renders the storyboard sub-view directly', async () => {
  location.hash = '#/dramas/dreamloom/storyboard/episode_001/table'
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByTestId('shot-table')).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: '格式' })).not.toBeInTheDocument()
})

test('outline selection mirrors the scene open in the canvas', async () => {
  location.hash = '#/dramas/dreamloom/storyboard/episode_001/canvas/scene_002'
  renderWithRuntime(<ScriptView />)
  const outline = await screen.findByTestId('dl-outline')
  expect(await screen.findByTestId('storyboard-canvas')).toBeInTheDocument()
  expect(within(outline).getByRole('button', { name: /^2\. 茶馆后门/ })).toHaveAttribute(
    'aria-current',
    'true',
  )
})

test('clicking an outline scene on a storyboard route opens it in the canvas', async () => {
  location.hash = '#/dramas/dreamloom/storyboard/episode_001/board'
  renderWithRuntime(<ScriptView />)
  const outline = await screen.findByTestId('dl-outline')
  // Board has no current scene: nothing highlighted.
  expect(outline.querySelector('[aria-current="true"]')).toBeNull()
  // First outline item is scene_001; clicking it opens that scene in the canvas.
  fireEvent.click(within(outline).getAllByRole('button')[0]!)
  expect(location.hash).toBe('#/dramas/dreamloom/storyboard/episode_001/canvas/scene_001')
  expect(await screen.findByTestId('storyboard-canvas')).toBeInTheDocument()
})

test('creating an episode on a storyboard route stays on the storyboard', async () => {
  location.hash = '#/dramas/dreamloom/storyboard/episode_001/board'
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByTestId('storyboard-view')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '新建集' }))
  expect(location.hash).toMatch(/^#\/dramas\/dreamloom\/storyboard\/episode_/)
  expect(location.hash).toMatch(/\/board$/)
})

test('格式 panel only shows on the 剧本 sub-view', async () => {
  renderWithRuntime(<ScriptView />)
  // Default 剧本: the right info panel (格式 heading) is visible.
  expect(await screen.findByRole('heading', { name: '格式' })).toBeInTheDocument()

  // 分镜: panel hidden; back to 剧本: visible again.
  fireEvent.click(screen.getByRole('tab', { name: '分镜' }))
  expect(await screen.findByTestId('storyboard-view')).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: '格式' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('tab', { name: '剧本' }))
  expect(await screen.findByRole('heading', { name: '格式' })).toBeInTheDocument()
})

test('头部按钮收起并再次展开右侧栏', async () => {
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByRole('heading', { name: '格式' })).toBeInTheDocument()

  // 顶部栏按钮收起:面板消失,按钮变成"展开"。
  fireEvent.click(screen.getByTestId('script-info-panel-toggle'))
  expect(screen.queryByRole('heading', { name: '格式' })).not.toBeInTheDocument()
  expect(screen.getByTestId('script-info-panel-toggle')).toHaveAccessibleName('展开右侧面板')

  // 再点一次展开,面板恢复。
  fireEvent.click(screen.getByTestId('script-info-panel-toggle'))
  expect(await screen.findByRole('heading', { name: '格式' })).toBeInTheDocument()
})

test('写作区渲染场次列表与格式切换，导出产生下载', async () => {
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByText('内景. 旧货码头 - 夜')).toBeInTheDocument() // fixture 场标
  // 场次侧栏大纲渲染
  expect(screen.getByTestId('script-outline-sidebar')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('tab', { name: '亚洲' }))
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

test('右侧栏在普通/分页模式间切换,路由带 view=paged', async () => {
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByTestId('script-view')).toBeInTheDocument()
  const editor = await screen.findByTestId('dl-script-editor')
  expect(editor).not.toHaveClass('dl-script-paged')
  expect(screen.getByRole('tab', { name: '普通' })).toHaveAttribute('aria-selected', 'true')

  fireEvent.click(screen.getByRole('tab', { name: '分页' }))
  expect(location.hash).toContain('view=paged')
  expect(await screen.findByTestId('dl-script-editor')).toHaveClass('dl-script-paged')
  expect(screen.getByRole('tab', { name: '分页' })).toHaveAttribute('aria-selected', 'true')

  fireEvent.click(screen.getByRole('tab', { name: '普通' }))
  expect(location.hash).not.toContain('view=paged')
})

test('分页深链直接渲染分页模式', async () => {
  location.hash = '#/dramas/dreamloom/episodes/episode_001?view=paged'
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByTestId('dl-script-editor')).toHaveClass('dl-script-paged')
})
