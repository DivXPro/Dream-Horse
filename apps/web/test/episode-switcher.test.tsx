import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import { act } from 'react'
import { createEpisode } from '@dreamloom/script-core'
import { EpisodeSwitcher } from '../src/components/EpisodeSwitcher.js'
import { renderWithRuntime } from './helpers.js'

// jsdom 的 getBoundingClientRect 恒返回零矩形;导轨可见性判断依赖真实几何,
// 按元素角色注入伪矩形模拟浏览器布局(与 script-react HookSidebar 测试一致)。
beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ) {
    if (this.hasAttribute('data-hook-sidebar')) return new DOMRect(0, 100, 240, 400)
    if (this.hasAttribute('data-hook-sidebar-item')) return new DOMRect(0, 100, 240, 30)
    return new DOMRect(0, 0, 0, 0)
  })
})
afterEach(() => {
  vi.restoreAllMocks()
})

function renderSwitcher() {
  const { runtime, ...rest } = renderWithRuntime(<EpisodeSwitcher episodeId="episode_001" />)
  let episode2!: ReturnType<typeof createEpisode>
  // createEpisode 触发 session 订阅 → setState,需要 act 包裹同步刷新列表。
  act(() => {
    episode2 = createEpisode(runtime.session, { title: '第 2 集' })
  })
  return { runtime, episode2, ...rest }
}

/** 某一行的 ⋯ 触发按钮(rowLi = 行内任意元素,取父行 li)。 */
function menuButtonOf(rowEl: HTMLElement) {
  const li = rowEl.closest('li')!
  return within(li).getByTestId('episode-menu')
}

test('剧集列表用 HookSidebar 拐角导轨表达选中，不再使用整行底色', async () => {
  const { episode2 } = renderSwitcher()
  const row1 = await screen.findByTestId('episode-item-episode_001')
  const sidebar = screen.getByTestId('episode-hook-sidebar')

  expect(sidebar).toHaveAttribute('data-hook-sidebar')
  expect(within(sidebar).getByTestId('hook-sidebar-active-rail')).toHaveAttribute(
    'data-visible',
    'true',
  )
  expect(row1.closest('li')).toHaveAttribute('data-hook-sidebar-item')
  expect(row1).toHaveAttribute('aria-current', 'page')
  expect(row1.closest('li')).not.toHaveClass('bg-accent', 'text-accent-foreground')
  expect(row1).toHaveClass('font-normal', 'text-foreground')

  const row2 = await screen.findByTestId(`episode-item-${episode2}`)
  expect(row2.closest('li')).toHaveAttribute('data-hook-sidebar-item')
  expect(row2).not.toHaveAttribute('aria-current')
  expect(row2.closest('li')).not.toHaveClass('hover:bg-muted')
  expect(row2).toHaveClass('font-normal', 'text-muted-foreground')
})

test('悬停或聚焦非当前剧集时显示淡色导轨，离开后收起', async () => {
  const { episode2 } = renderSwitcher()
  const sidebar = screen.getByTestId('episode-hook-sidebar')
  const row2 = await screen.findByTestId(`episode-item-${episode2}`)
  const hoverRail = within(sidebar).getByTestId('hook-sidebar-hover-rail')

  expect(hoverRail).toHaveAttribute('data-visible', 'false')
  fireEvent.mouseOver(menuButtonOf(row2))
  expect(hoverRail).toHaveAttribute('data-visible', 'true')
  fireEvent.mouseLeave(sidebar)
  expect(hoverRail).toHaveAttribute('data-visible', 'false')

  fireEvent.focus(row2)
  expect(hoverRail).toHaveAttribute('data-visible', 'true')
  fireEvent.blur(row2)
  expect(hoverRail).toHaveAttribute('data-visible', 'false')
})

test('每行的 ⋯ 菜单常挂载:选中行常显,其余行 hover 显隐(opacity 由 group-hover 控制)', async () => {
  const { episode2 } = renderSwitcher()
  const row1 = await screen.findByTestId('episode-item-episode_001')
  const row2 = await screen.findByTestId(`episode-item-${episode2}`)

  // 选中行:无透明类,常显;图标默认淡色,hover 才显示底色并加深。
  const menu1 = menuButtonOf(row1)
  expect(menu1).not.toHaveClass('opacity-0')
  expect(menu1).toHaveClass('size-7', 'text-muted-foreground', 'hover:bg-muted', 'hover:text-foreground')
  // 非选中行:默认透明,hover 行时由 group-hover 显示——不再用 invisible 整体摘除。
  const menu2 = menuButtonOf(row2)
  expect(menu2).toHaveClass('opacity-0')
  expect(menu2).toHaveClass('group-hover:opacity-100')
  expect(menu2).not.toHaveClass('invisible')
})

test('非选中行 hover 出的菜单执行重命名时作用于该行(预填该行标题)', async () => {
  const { runtime, episode2 } = renderSwitcher()
  const row2 = await screen.findByTestId(`episode-item-${episode2}`)

  fireEvent.click(menuButtonOf(row2))
  fireEvent.click(await screen.findByTestId('episode-rename-item'))

  // 行内重命名落在被 hover 的那一行,预填该集标题。
  const input = screen.getByTestId('episode-rename-input')
  expect(input).toHaveValue('第 2 集')
  expect(row2).not.toBeInTheDocument()

  fireEvent.change(input, { target: { value: '第二集' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(runtime.session.getEpisodeTitle(episode2)).toBe('第二集')
  // 选中集标题不受影响。
  expect(runtime.session.getEpisodeTitle('episode_001')).toBe('暗河')
})

test('非选中行 hover 出的菜单执行删除时作用于该行(确认框标题与落删一致)', async () => {
  const { runtime, episode2 } = renderSwitcher()
  const row2 = await screen.findByTestId(`episode-item-${episode2}`)

  fireEvent.click(menuButtonOf(row2))
  fireEvent.click(await screen.findByTestId('episode-delete-item'))

  expect(await screen.findByTestId('episode-delete-dialog')).toBeInTheDocument()
  expect(screen.getByText('删除剧集')).toBeInTheDocument()

  fireEvent.click(screen.getByTestId('episode-delete-confirm'))
  expect(runtime.session.getEpisodeIds()).not.toContain(episode2)
  expect(runtime.session.getEpisodeIds()).toContain('episode_001')
})

test('重命名输入框占满整行:⋯ 按钮位让位(hidden),输入框通栏', async () => {
  const { episode2 } = renderSwitcher()
  const row2 = await screen.findByTestId(`episode-item-${episode2}`)
  // 先取行容器:进入重命名后行按钮会被输入框替换(脱离文档)。
  const li = row2.closest('li')!

  fireEvent.doubleClick(row2)
  const input = screen.getByTestId('episode-rename-input')
  // 输入框撑满行宽(含 ⋯ 位置):flex-1 + 通栏宽。
  expect(input).toHaveClass('flex-1')
  expect(input).toHaveClass('w-full')
  // ⋯ 按钮在行内重命名期间不占位(display:none),而非仅透明。
  expect(within(li).getByTestId('episode-menu')).toHaveClass('hidden')
})

test('集名渲染为共享悬停滚动结构:外层裁剪容器 + 内层不换行文本(hover 时左滚呈现全名)', async () => {
  const { episode2 } = renderSwitcher()
  const row2 = await screen.findByTestId(`episode-item-${episode2}`)
  const text = within(row2).getByText('第 2 集')
  // 内层:不换行、可平移的文本条(共享组件,样式见 script-react styles.css)。
  expect(text).toHaveClass('dl-hover-scroll-text')
  // 外层:裁剪容器(container,hover 动画的 100cqw 以它为基准)。
  const clip = text.parentElement!
  expect(clip).toHaveClass('dl-hover-scroll')
})

test('双击剧集名称等同重命名:预填该行标题进入行内编辑', async () => {
  const { runtime, episode2 } = renderSwitcher()
  const row2 = await screen.findByTestId(`episode-item-${episode2}`)

  fireEvent.doubleClick(row2)
  const input = screen.getByTestId('episode-rename-input')
  expect(input).toHaveValue('第 2 集')

  fireEvent.change(input, { target: { value: '第二集' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(runtime.session.getEpisodeTitle(episode2)).toBe('第二集')
  // 选中集不受影响。
  expect(runtime.session.getEpisodeTitle('episode_001')).toBe('暗河')
})
