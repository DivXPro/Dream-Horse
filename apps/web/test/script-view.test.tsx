import '@testing-library/jest-dom/vitest'
import { beforeEach, expect, test } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { createId } from '@dreamloom/script-core'
import type { SceneId, Shot } from '@dreamloom/script-core'
import { ScriptView } from '../src/views/ScriptView.js'
import { renderWithRuntime } from './helpers.js'

beforeEach(() => {
  location.hash = '#/dramas/dreamloom'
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
  expect(heading?.closest('[data-hook-sidebar]')).toBeNull()
  expect(heading?.closest('[data-testid="episode-switcher"]')).not.toBeNull()
  expect(heading?.parentElement).toHaveClass('pl-0.5')
})

test('场次列表带固定的淡色标题', async () => {
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByTestId('script-view')).toBeInTheDocument()

  const heading = screen.queryByRole('heading', { name: '场次', level: 2 })
  expect(heading).not.toBeNull()
  expect(heading).toHaveClass('text-muted-foreground', 'px-0.5', 'pb-3')
  expect(heading?.closest('[data-hook-sidebar]')).toBeNull()
  expect(heading?.parentElement).toHaveAttribute('data-testid', 'script-outline-sidebar')
  expect(heading?.nextElementSibling).toHaveClass('overflow-auto')
})

test('剧集列表选中与未选中项通过文字颜色区分', async () => {
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByTestId('episode-switcher')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '新建集' }))

  const selected = await screen.findByRole('button', { name: '第 2 集', current: 'page' })
  const unselected = screen.getByRole('button', { name: '暗河' })
  expect(selected).toHaveClass('font-normal', 'text-accent-ink')
  expect(unselected).toHaveClass('font-normal', 'text-muted-foreground')
  expect(selected.closest('li')).toHaveAttribute('data-hook-sidebar-item')
  expect(unselected.closest('li')).toHaveAttribute('data-hook-sidebar-item')
})

test('sub-nav switches between 剧本 editor and 分镜 storyboard', async () => {
  renderWithRuntime(<ScriptView />)
  // Default: script editor visible, storyboard not.
  expect(await screen.findByTestId('script-view')).toBeInTheDocument()
  expect(screen.queryByTestId('storyboard-view')).not.toBeInTheDocument()

  // 切换器住在左侧栏(剧集/场次 sidebar)里,不在剧本区头部。
  const nav = screen.getByRole('navigation', { name: '编剧模式' })
  expect(nav.closest('aside')).not.toBeNull()
  expect(screen.getByRole('tab', { name: '剧本' })).toHaveClass('font-normal')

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
  // 打开剧本信息栏;切到分镜后整个右栏隐藏,切回时保留展开状态。
  fireEvent.click(screen.getByTestId('script-right-action-info'))
  expect(await screen.findByRole('heading', { name: '格式' })).toBeInTheDocument()

  fireEvent.click(screen.getByRole('tab', { name: '分镜' }))
  expect(await screen.findByTestId('storyboard-view')).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: '格式' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('tab', { name: '剧本' }))
  expect(await screen.findByRole('heading', { name: '格式' })).toBeInTheDocument()
})

test('信息按钮收起并再次展开右侧栏', async () => {
  renderWithRuntime(<ScriptView />)
  const trigger = screen.getByTestId('script-right-action-info')
  fireEvent.click(trigger)
  expect(await screen.findByRole('heading', { name: '格式' })).toBeInTheDocument()

  fireEvent.click(trigger)
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'closed')
  expect(trigger).toHaveAttribute('aria-expanded', 'false')

  fireEvent.click(trigger)
  expect(await screen.findByRole('heading', { name: '格式' })).toBeInTheDocument()
})

test('场号开关控制场次块的场号显示', async () => {
  const { runtime } = renderWithRuntime(<ScriptView />)
  await screen.findByText('内景. 旧货码头 - 夜')
  fireEvent.click(screen.getByTestId('script-right-action-info'))
  const sceneNo = () => document.querySelector('.dl-scene-no')
  // 默认隐藏:无场号文本。
  expect(sceneNo()).toHaveAttribute('hidden')
  expect(sceneNo()).toHaveTextContent('')

  // 打开开关:配置落库,场次块即时渲染场号。
  fireEvent.click(screen.getByTestId('show-scene-numbers'))
  await waitFor(() => expect(runtime.session.getFormatConfig().showSceneNumbers).toBe(true))
  expect(sceneNo()).not.toHaveAttribute('hidden')
  expect(sceneNo()).toHaveTextContent('1.')

  // 关掉:场号收回。
  fireEvent.click(screen.getByTestId('show-scene-numbers'))
  await waitFor(() => expect(runtime.session.getFormatConfig().showSceneNumbers).toBe(false))
  expect(sceneNo()).toHaveAttribute('hidden')
})

test('剧本数据显示分镜数并随分镜增删刷新', async () => {
  const { runtime } = renderWithRuntime(<ScriptView />)
  await screen.findByText('内景. 旧货码头 - 夜')
  fireEvent.click(screen.getByTestId('script-right-action-info'))
  const stat = () => screen.getByText('分镜数').parentElement!
  // fixture 没有分镜,初始为 0。
  expect(stat()).toHaveTextContent('分镜数0')

  const shot: Shot = {
    id: createId('shot'),
    episodeId: 'episode_001',
    sceneId: 'scene_001' as SceneId,
    order: 0,
    description: '测试分镜',
    createdAt: 0,
  }
  act(() => runtime.session.upsertShot(shot))
  await waitFor(() => expect(stat()).toHaveTextContent('分镜数1'))

  act(() => runtime.session.deleteShot(shot.id))
  await waitFor(() => expect(stat()).toHaveTextContent('分镜数0'))
})

test('写作区渲染场次列表与格式切换', async () => {
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByText('内景. 旧货码头 - 夜')).toBeInTheDocument() // fixture 场标
  // 场次侧栏大纲渲染
  expect(screen.getByTestId('script-outline-sidebar')).toBeInTheDocument()
  // 格式切换仍可用(导出按钮已从侧栏移除,见 ScriptInfoPanel 的 scope 注释)。
  fireEvent.click(screen.getByTestId('script-right-action-info'))
  fireEvent.click(screen.getByRole('tab', { name: '亚洲' }))
  expect(screen.getByRole('tab', { name: '亚洲' })).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('tab', { name: '亚洲' })).toHaveClass('font-normal')
})

test('右侧栏在普通/分页模式间切换,路由带 view=paged', async () => {
  renderWithRuntime(<ScriptView />)
  expect(await screen.findByTestId('script-view')).toBeInTheDocument()
  const editor = await screen.findByTestId('dl-script-editor')
  expect(editor).not.toHaveClass('dl-script-paged')
  fireEvent.click(screen.getByTestId('script-right-action-info'))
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
