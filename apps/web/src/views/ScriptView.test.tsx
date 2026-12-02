import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { toast } from 'sonner'
import { createDramaSession, createInitialDramaSession } from '@dreamloom/script-core'
import { SELECTION_CHANGE_EVENT } from '@dreamloom/script-react'
import { ScriptView } from './ScriptView.js'
import { useSelectionContext } from '../agent/selection-context.js'
import { createTestRuntime, renderWithRuntime } from '../../test/helpers.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AgentClientConfig } from '../agent/api.js'
import { requestDiff, requestHideDiff } from '../agent/history/diff-request.js'
import { setWritingEntry } from '../dramas/api.js'

vi.mock('sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}))
vi.mock('../dramas/api.js', () => ({
  setWritingEntry: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('../outline/api.js', () => ({
  listEpisodeOutlines: vi.fn().mockResolvedValue([]),
  saveEpisodeOutline: vi.fn().mockResolvedValue(undefined),
  deleteEpisodeOutline: vi.fn().mockResolvedValue(undefined),
  getFilmBlueprint: vi.fn().mockResolvedValue({ blueprint: null, beats: [] }),
  saveFilmBlueprint: vi.fn().mockResolvedValue(undefined),
  createFilmBeat: vi.fn(),
  updateFilmBeat: vi.fn(),
  deleteFilmBeat: vi.fn(),
  reorderFilmBeats: vi.fn(),
}))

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
  vi.mocked(setWritingEntry).mockClear()
})

test('剧集写作子导航显示大纲，并保留分集导航', () => {
  renderWithRuntime(<ScriptView />)

  const subnav = screen.getByTestId('script-subnav')
  expect(within(subnav).getByRole('tab', { name: '大纲' })).toBeInTheDocument()
  expect(within(subnav).queryByRole('tab', { name: '蓝图' })).not.toBeInTheDocument()
  expect(screen.getByTestId('episode-switcher')).toBeInTheDocument()
})

test('电影写作子导航显示蓝图，并隐藏分集导航', () => {
  const runtime = { ...createTestRuntime(), medium: 'film' as const }
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <ScriptView />
    </AppRuntimeContext.Provider>,
  )

  const subnav = screen.getByTestId('script-subnav')
  expect(within(subnav).getByRole('tab', { name: '蓝图' })).toBeInTheDocument()
  expect(within(subnav).queryByRole('tab', { name: '大纲' })).not.toBeInTheDocument()
  expect(screen.queryByTestId('episode-switcher')).not.toBeInTheDocument()
  expect(screen.getByText('电影 · 全片')).toBeInTheDocument()
})

test('交互剧本从旧分集大纲路径打开时进入连续稿', async () => {
  location.hash = '#/dramas/dreamloom/outline'
  const runtime = { ...createTestRuntime(), medium: 'interactive' as const }
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <ScriptView />
    </AppRuntimeContext.Provider>,
  )

  expect(await screen.findByTestId('dl-script-editor')).toBeInTheDocument()
  expect(screen.getByTestId('script-outline-sidebar')).toBeInTheDocument()
  expect(screen.queryByTestId('episode-switcher')).not.toBeInTheDocument()
  expect(screen.queryByTestId('script-subnav')).not.toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/script')
})

test('新互动影游用剧情流程工作区，新增节点在正文中创建固定场头', async () => {
  const runtime = {
    ...createTestRuntime(),
    medium: 'interactive' as const,
    session: createInitialDramaSession({ dramaId: 'dreamloom', title: '末班渡轮', medium: 'interactive' }),
  }
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <ScriptView />
    </AppRuntimeContext.Provider>,
  )

  const workspace = screen.getByTestId('interactive-project-view')
  expect(screen.queryByTestId('episode-switcher')).not.toBeInTheDocument()
  expect(within(workspace).getByRole('tab', { name: '分镜' })).toBeInTheDocument()
  const toolbar = within(workspace).getByRole('toolbar', { name: '剧情流程' })
  fireEvent.click(within(toolbar).getByRole('button', { name: '新增节点' }))

  const node = runtime.session.getInteractiveProject()?.flows[0]?.nodes[0]
  expect(node?.name).toBe('新场次')
  expect(node?.media).toEqual({ kind: 'video' })
  expect(node?.sceneId && runtime.session.getScene(node.sceneId)?.episodeId).toBe('script')
  expect(await within(workspace).findByRole('button', { name: '编辑剧本' })).toBeEnabled()

  fireEvent.click(within(workspace).getByRole('tab', { name: '分镜' }))
  expect(await screen.findByRole('heading', { name: '新场次' })).toBeVisible()
})

test('互动影游从画布右键新增场次和指定跳转节点，并把全剧起点放到节点右键', async () => {
  const user = userEvent.setup()
  const session = createInitialDramaSession({ dramaId: 'dreamloom', title: '末班渡轮', medium: 'interactive' })
  const flow = session.getInteractiveProject()!.flows[0]!
  const pier = session.addInteractiveFlow('渡口')
  session.addInteractiveNode(pier.id, { name: '候船', x: 0, y: 0 })
  const arrival = session.addInteractiveNode(pier.id, { name: '抵达码头', x: 240, y: 0 })
  location.hash = `#/dramas/dreamloom/script?flow=${flow.id}`
  const runtime = { ...createTestRuntime(), medium: 'interactive' as const, session }
  render(<AppRuntimeContext.Provider value={runtime}><ScriptView /></AppRuntimeContext.Provider>)

  const toolbar = screen.getByRole('toolbar', { name: '剧情流程' })
  expect(within(toolbar).queryByRole('button', { name: '项目起点' })).not.toBeInTheDocument()
  expect(within(toolbar).queryByRole('button', { name: '连线样式' })).not.toBeInTheDocument()

  const canvas = screen.getByRole('application', { name: '剧情流程图' })
  const pane = canvas.querySelector('.react-flow__pane')!
  const openMenu = () => {
    fireEvent.contextMenu(pane, { button: 2, clientX: 80, clientY: 50 })
    return screen.getByRole('menu', { name: '画布操作' })
  }

  let menu = openMenu()
  await user.click(within(menu).getByRole('menuitem', { name: '新增场次节点' }))
  const scene = session.getInteractiveProject()!.flows[0]!.nodes[0]!
  expect(scene).toMatchObject({ name: '新场次', sceneId: expect.any(String) })

  menu = openMenu()
  await user.hover(within(menu).getByRole('menuitem', { name: '新增跳转节点' }))
  const jumpMenu = await screen.findByRole('menu', { name: '新增跳转节点' })
  expect(within(jumpMenu).getByRole('menuitem', { name: '渡口 · 候船' })).toBeInTheDocument()
  fireEvent.click(within(jumpMenu).getByRole('menuitem', { name: '渡口 · 抵达码头' }))
  const jump = session.getInteractiveProject()!.flows[0]!.nodes.find(({ jumpTarget }) => jumpTarget)!
  expect(jump.jumpTarget).toEqual({ flowId: pier.id, nodeId: arrival.id })

  fireEvent.contextMenu(within(screen.getByRole('navigation', { name: '场次节点' })).getByRole('button', { name: /新场次/ }))
  menu = await screen.findByRole('menu', { name: '节点操作' })
  await user.click(within(menu).getByRole('menuitem', { name: '设为项目起点' }))
  expect(session.getInteractiveProject()?.entry).toEqual({ flowId: flow.id, nodeId: scene.id })

  menu = openMenu()
  expect(within(menu).getByRole('menuitem', { name: '设置项目起点' })).toBeInTheDocument()
  await user.hover(within(menu).getByRole('menuitem', { name: '连线样式' }))
  const styleMenu = await screen.findByRole('menu', { name: '连线样式' })
  expect(within(styleMenu).getByRole('menuitemradio', { name: '曲线', checked: true })).toBeInTheDocument()
  expect(within(styleMenu).getByRole('menuitemradio', { name: '小圆角折线', checked: false })).toBeInTheDocument()
})

test('互动影游从不同画布进入同一份全剧大纲', async () => {
  const session = createInitialDramaSession({ dramaId: 'dreamloom', title: '末班渡轮', medium: 'interactive' })
  const warehouse = session.getInteractiveProject()!.flows[0]!
  session.addInteractiveFlow('渡口')
  const runtime = { ...createTestRuntime(), medium: 'interactive' as const, dramaName: '末班渡轮', session }
  render(
    <AppRuntimeContext.Provider value={runtime}>
      <ScriptView />
    </AppRuntimeContext.Provider>,
  )

  fireEvent.click(screen.getByRole('button', { name: '渡口' }))
  fireEvent.click(screen.getByRole('tab', { name: '大纲' }))
  expect(await screen.findByRole('textbox', { name: '全剧大纲' })).toBeVisible()
  expect(screen.queryByRole('navigation', { name: '剧情流程' })).not.toBeInTheDocument()
  expect(screen.getByTestId('outline-document-title')).toHaveTextContent('末班渡轮')

  act(() => session.updateInteractiveOutline('从仓库找到钥匙后，赶到渡口。'))
  fireEvent.click(screen.getByRole('tab', { name: '剧本' }))
  expect(await screen.findByRole('button', { name: '渡口' })).toHaveAttribute('aria-current', 'page')
  fireEvent.click(screen.getByRole('button', { name: warehouse.name }))
  fireEvent.click(screen.getByRole('tab', { name: '大纲' }))
  expect(await screen.findByRole('textbox', { name: '全剧大纲' })).toHaveTextContent('从仓库找到钥匙后，赶到渡口。')
})

test('互动影游可确认删除画布、撤销删除并在空项目中新增画布', async () => {
  const user = userEvent.setup()
  const session = createInitialDramaSession({ dramaId: 'dreamloom', title: '末班渡轮', medium: 'interactive' })
  const first = session.getInteractiveProject()!.flows[0]!
  const second = session.addInteractiveFlow('渡口')
  location.hash = `#/dramas/dreamloom/script?flow=${first.id}`
  const runtime = { ...createTestRuntime(), medium: 'interactive' as const, session }
  render(<AppRuntimeContext.Provider value={runtime}><ScriptView /></AppRuntimeContext.Provider>)

  async function openDelete(name: string) {
    await user.click(screen.getByRole('button', { name: `画布操作 · ${name}` }))
    await user.click(await screen.findByRole('menuitem', { name: '删除画布' }))
    return within(await screen.findByRole('dialog', { name: '确认删除画布？' }))
  }

  let dialog = await openDelete(first.name)
  await user.click(dialog.getByRole('button', { name: '取消' }))
  expect(session.getInteractiveProject()?.flows).toEqual([first, second])
  dialog = await openDelete(first.name)
  await user.click(dialog.getByRole('button', { name: '删除画布' }))
  expect(await screen.findByRole('button', { name: second.name })).toHaveAttribute('aria-current', 'page')
  expect(location.hash).toContain(`flow=${second.id}`)

  dialog = await openDelete(second.name)
  await user.click(dialog.getByRole('button', { name: '删除画布' }))
  expect(await screen.findByText('还没有画布。')).toBeVisible()
  await user.click(screen.getByRole('button', { name: '撤销' }))
  expect(await screen.findByRole('button', { name: second.name })).toHaveAttribute('aria-current', 'page')

  dialog = await openDelete(second.name)
  await user.click(dialog.getByRole('button', { name: '删除画布' }))
  await user.click(screen.getByRole('button', { name: '新增流程' }))
  const create = within(await screen.findByRole('dialog', { name: '新增流程' }))
  await user.type(create.getByRole('textbox', { name: '流程名称' }), '尾声')
  await user.click(create.getByRole('button', { name: '新增流程' }))
  expect(await screen.findByRole('button', { name: '尾声' })).toHaveAttribute('aria-current', 'page')
  expect(session.getInteractiveProject()?.flows.map(({ name }) => name)).toEqual(['尾声'])
})

test('互动影游同步删除后更新已失效的场次链接', async () => {
  const draft = createInitialDramaSession({ dramaId: 'dreamloom', title: '末班渡轮', medium: 'interactive' })
  const removed = draft.getInteractiveProject()!.flows[0]!
  const kept = draft.addInteractiveFlow('渡口')
  const start = draft.addInteractiveNode(removed.id, { name: '开场', x: 0, y: 0 })
  const snapshot = draft.exportSnapshot()
  const session = createDramaSession(snapshot)
  const agent = createDramaSession(snapshot)
  const baseline = session.getVersionBytes()
  location.hash = `#/dramas/dreamloom/script?flow=${removed.id}&node=${start.id}`
  const runtime = { ...createTestRuntime(), medium: 'interactive' as const, session }
  render(<AppRuntimeContext.Provider value={runtime}><ScriptView /></AppRuntimeContext.Provider>)
  expect(screen.getByRole('complementary', { name: '节点属性' })).toBeInTheDocument()

  agent.removeInteractiveFlow(removed.id)
  act(() => session.importUpdate(agent.exportUpdateFrom(baseline)))

  await waitFor(() => expect(location.hash).toBe(`#/dramas/dreamloom/script?flow=${kept.id}`))
  expect(screen.getByRole('button', { name: kept.name })).toHaveAttribute('aria-current', 'page')
  expect(screen.queryByRole('complementary', { name: '节点属性' })).not.toBeInTheDocument()
})

test('互动影游从分镜入口按流程定位同名视频节点，镜头写入当前节点', async () => {
  location.hash = '#/dramas/dreamloom/storyboard'
  const session = createInitialDramaSession({ dramaId: 'dreamloom', title: '末班渡轮', medium: 'interactive' })
  const firstFlow = session.getInteractiveProject()!.flows[0]!
  const secondFlow = session.addInteractiveFlow('渡口')
  const firstVideo = session.addInteractiveNode(firstFlow.id, { name: '开门', x: 0, y: 0 })
  const secondVideo = session.addInteractiveNode(secondFlow.id, { name: '开门', x: 0, y: 0 })
  const narration = session.addInteractiveNode(secondFlow.id, { name: '旁白', x: 0, y: 120 })
  const firstRef = { flowId: firstFlow.id, nodeId: firstVideo.id }
  session.updateInteractiveNode({ flowId: secondFlow.id, nodeId: narration.id }, { media: undefined })
  session.setInteractiveEntry(firstRef)
  const runtime = { ...createTestRuntime(), medium: 'interactive' as const, session }
  render(<AppRuntimeContext.Provider value={runtime}><ScriptView /></AppRuntimeContext.Provider>)

  expect(screen.getByRole('tab', { name: '分镜' })).toHaveAttribute('aria-selected', 'true')
  const flows = within(screen.getByRole('navigation', { name: '剧情流程' }))
  expect(flows.getByRole('button', { name: '末班渡轮' })).toHaveAttribute('aria-current', 'page')
  fireEvent.click(flows.getByRole('button', { name: '渡口' }))
  await waitFor(() => expect(flows.getByRole('button', { name: '渡口' })).toHaveAttribute('aria-current', 'page'))
  expect(location.hash).toContain(`flow=${secondFlow.id}&node=${secondVideo.id}`)
  expect(within(screen.getByRole('navigation', { name: '场次节点' })).queryByRole('button', { name: /旁白/ })).toBeNull()
  fireEvent.click(await screen.findByRole('button', { name: '新增镜头' }))

  expect(session.getShotsByScene(secondVideo.sceneId)).toHaveLength(1)
  expect(session.getShotsByScene(firstVideo.sceneId)).toHaveLength(0)
})

test('视频节点的右键分镜入口打开菜单所属节点，文字节点不显示入口', async () => {
  const session = createInitialDramaSession({ dramaId: 'dreamloom', title: '末班渡轮', medium: 'interactive' })
  const flow = session.getInteractiveProject()!.flows[0]!
  const narration = session.addInteractiveNode(flow.id, { name: '旁白', x: 0, y: 0 })
  const video = session.addInteractiveNode(flow.id, { name: '码头', x: 240, y: 0 })
  session.updateInteractiveNode({ flowId: flow.id, nodeId: narration.id }, { media: undefined })
  const runtime = { ...createTestRuntime(), medium: 'interactive' as const, session }
  render(<AppRuntimeContext.Provider value={runtime}><ScriptView /></AppRuntimeContext.Provider>)

  const nodes = within(screen.getByRole('navigation', { name: '场次节点' }))
  fireEvent.contextMenu(nodes.getByRole('button', { name: /旁白/ }))
  const menu = await screen.findByRole('menu', { name: '节点操作' })
  expect(within(menu).queryByRole('menuitem', { name: '打开分镜' })).toBeNull()
  fireEvent.keyDown(menu, { key: 'Escape' })

  fireEvent.contextMenu(nodes.getByRole('button', { name: /码头/ }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '打开分镜' }))
  expect(await screen.findByRole('heading', { name: '码头' })).toBeVisible()
  expect(location.hash).toBe(`#/dramas/dreamloom/storyboard?flow=${flow.id}&node=${video.id}`)
})

test('流程画布可通过右键菜单和快捷键撤销重做，文本输入保留自己的快捷键', async () => {
  const session = createInitialDramaSession({ dramaId: 'dreamloom', title: '末班渡轮', medium: 'interactive' })
  const runtime = { ...createTestRuntime(), medium: 'interactive' as const, session }
  const user = userEvent.setup()
  render(<AppRuntimeContext.Provider value={runtime}><ScriptView /></AppRuntimeContext.Provider>)
  const canvas = screen.getByRole('application', { name: '剧情流程图' })
  const pane = canvas.querySelector('.react-flow__pane')!
  const openMenu = () => {
    fireEvent.contextMenu(pane, { button: 2, clientX: 80, clientY: 50 })
    return screen.getByRole('menu', { name: '画布操作' })
  }
  const nodes = () => session.getInteractiveProject()!.flows[0]!.nodes

  let menu = openMenu()
  expect(within(menu).getByRole('menuitem', { name: /撤销/ })).toHaveAttribute('aria-disabled', 'true')
  expect(within(menu).getByRole('menuitem', { name: /重做/ })).toHaveAttribute('aria-disabled', 'true')
  fireEvent.keyDown(menu, { key: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: '新增第一个节点' }))
  const [node] = nodes()
  expect(node?.sceneId).toBeDefined()
  const sceneId = node!.sceneId!
  expect(session.getScene(sceneId)).toBeDefined()
  expect(session.interactiveHistory.canUndo()).toBe(true)

  const name = await screen.findByRole('textbox', { name: '节点名称' })
  expect(fireEvent.keyDown(name, { key: 'z', ctrlKey: true })).toBe(true)
  expect(nodes()).toEqual([node])

  menu = openMenu()
  const undo = within(menu).getByRole('menuitem', { name: /撤销/ })
  expect(undo).not.toHaveAttribute('aria-disabled', 'true')
  await user.click(undo)
  expect(session.interactiveHistory.canRedo()).toBe(true)
  expect(nodes()).toEqual([])
  expect(session.getScene(sceneId)).toBeUndefined()
  expect(location.hash).not.toContain('node=')

  menu = openMenu()
  expect(within(menu).getByRole('menuitem', { name: /撤销/ })).toHaveAttribute('aria-disabled', 'true')
  await user.click(within(menu).getByRole('menuitem', { name: /重做/ }))
  expect(nodes()).toEqual([node])
  expect(session.getScene(sceneId)).toBeDefined()

  fireEvent.pointerDown(pane, { button: 0 })
  expect(canvas).toHaveFocus()
  fireEvent.keyDown(canvas, { key: 'z', metaKey: true })
  expect(nodes()).toEqual([])
  fireEvent.keyDown(canvas, { key: 'Z', metaKey: true, shiftKey: true })
  expect(nodes()).toEqual([node])
  fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
  expect(nodes()).toEqual([])
  fireEvent.keyDown(canvas, { key: 'y', ctrlKey: true })
  expect(nodes()).toEqual([node])

  const sidebar = within(screen.getByRole('navigation', { name: '场次节点' }))
  fireEvent.click(sidebar.getByRole('button', { name: /新场次/ }))
  fireEvent.click(within(screen.getByRole('toolbar', { name: '剧情流程' })).getByRole('button', { name: 'Play' }))
  expect(screen.getByRole('button', { name: '结束 Play' })).toBeInTheDocument()
  fireEvent.keyDown(canvas, { key: 'z', ctrlKey: true })
  fireEvent.contextMenu(pane, { button: 2 })
  expect(nodes()).toEqual([node])
  expect(screen.queryByRole('menu', { name: '画布操作' })).not.toBeInTheDocument()
})

test('互动分镜板和镜头表只显示当前流程的视频节点，并能定位镜头和切换场次', async () => {
  const session = createInitialDramaSession({ dramaId: 'dreamloom', title: '末班渡轮', medium: 'interactive' })
  const flow = session.getInteractiveProject()!.flows[0]!
  const crossing = session.addInteractiveFlow('渡口')
  const first = session.addInteractiveNode(flow.id, { name: '仓库', x: 0, y: 0 })
  const narration = session.addInteractiveNode(flow.id, { name: '旁白', x: 240, y: 0 })
  const next = session.addInteractiveNode(flow.id, { name: '码头', x: 480, y: 0 })
  const otherFlow = session.addInteractiveNode(crossing.id, { name: '上船', x: 0, y: 0 })
  session.updateInteractiveNode({ flowId: flow.id, nodeId: narration.id }, { media: undefined })
  session.upsertShot({ id: 'shot_departure', sceneId: next.sceneId, episodeId: 'script', order: 0, description: '渡轮离岸', createdAt: 1 })
  location.hash = `#/dramas/dreamloom/storyboard?flow=${flow.id}&node=${first.id}`
  const runtime = { ...createTestRuntime(), medium: 'interactive' as const, session }
  render(<AppRuntimeContext.Provider value={runtime}><ScriptView /></AppRuntimeContext.Provider>)

  fireEvent.click(screen.getByRole('tab', { name: '分镜板' }))
  const board = await screen.findByTestId('storyboard-view')
  expect(within(board).getByTestId(`scene-strip-${first.sceneId}`)).toBeVisible()
  expect(within(board).getByRole('heading', { name: '码头' })).toBeVisible()
  expect(within(board).queryByTestId(`scene-strip-${narration.sceneId}`)).toBeNull()
  expect(within(board).queryByTestId(`scene-strip-${otherFlow.sceneId}`)).toBeNull()
  expect(within(board).getAllByRole('button', { name: '自动分镜' })).toHaveLength(2)

  fireEvent.click(screen.getByRole('tab', { name: '镜头表' }))
  const table = await screen.findByTestId('shot-table')
  expect(await within(table).findByText('渡轮离岸')).toBeVisible()
  expect(within(table).queryByTestId(`shot-group-${otherFlow.sceneId}`)).toBeNull()
  expect(location.hash).toContain('tab=table')
  fireEvent.click(within(table).getByTestId('shot-row-shot_departure'))

  expect(await screen.findByRole('heading', { name: '码头' })).toBeVisible()
  expect(screen.getByTestId('canvas-card-shot_departure')).toHaveAttribute('data-highlighted', 'true')
  fireEvent.click(screen.getByRole('button', { name: '上一场' }))
  expect(await screen.findByRole('heading', { name: '仓库' })).toBeVisible()
})

test('切换写作子导航会记录下次打开的工作区', async () => {
  renderWithRuntime(<ScriptView />)

  fireEvent.click(within(screen.getByTestId('script-subnav')).getByRole('tab', { name: '大纲' }))
  expect(location.hash).toBe('#/dramas/dreamloom/outline/episode_001')
  expect(setWritingEntry).toHaveBeenCalledWith('dreamloom', 'outline')
  expect(await screen.findByTestId('series-outline-view')).toBeInTheDocument()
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
  expect(info.querySelector('[data-icon="b"] svg')).not.toBeNull()
  expect(info).toHaveClass('bg-muted')
  expect(screen.getByText('剧本数据')).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: '普通' }).querySelector('svg')).not.toBeNull()
  expect(screen.getByRole('tab', { name: '分页' }).querySelector('svg')).not.toBeNull()
  expect(screen.getByRole('tab', { name: '好莱坞' }).querySelector('svg')).not.toBeNull()
  expect(screen.getByRole('tab', { name: '亚洲' }).querySelector('svg')).not.toBeNull()
  expect(screen.getByText('格式配置').closest('section')).toBe(
    screen.getByText('格式').closest('section'),
  )
  expect(screen.getByText('剧本数据').closest('section')).toHaveClass('mt-auto')
  expect(screen.getByText('剧本数据').closest('section')?.querySelector('dl')).toHaveClass(
    'gap-2.5',
  )

  fireEvent.click(comments)
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'open')
  expect(info).toHaveAttribute('aria-expanded', 'false')
  expect(info.querySelector('[data-icon="a"] svg')).not.toBeNull()
  expect(comments).toHaveAttribute('aria-expanded', 'true')
  expect(comments.querySelector('[data-icon="b"] svg')).not.toBeNull()
  expect(comments).toHaveClass('bg-muted')
  expect(screen.getByTestId('script-notes-panel-content')).toBeInTheDocument()

  fireEvent.click(comments)
  expect(screen.getByTestId('script-right-panel')).toHaveAttribute('data-state', 'closed')
  expect(comments).toHaveAttribute('aria-expanded', 'false')
  expect(comments.querySelector('[data-icon="a"] svg')).not.toBeNull()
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
  // 失败要有自己的文案,不能复用“暂无改动记录”(那会把失败说成没有历史)。
  expect(screen.getByTestId('script-history-preview-error')).toHaveTextContent('没能重建出来')
  // 选了桶就不能回落到实时文档(否则会被当成历史版本,还能写回实时会话)。
  await waitFor(() => expect(container.querySelector('.ProseMirror')).toBeNull())
  expect(screen.queryByTestId('script-history-preview-loading')).not.toBeInTheDocument()
})

/**
 * Serve one history batch whose single `update` event claims the episode's
 * second block went from `beforeText` to `afterText`.
 */
function batchEventsResponse(afterText: string, beforeText: string): Response {
  const runtime = createTestRuntime()
  const episodeId = runtime.session.getEpisodeIds()[0]!
  const blocks = runtime.session.getEpisodeBlocks(episodeId)
  const block = blocks[1]!
  const anchor = {
    episodeId,
    sceneId: null,
    afterBlockId: blocks[0]!.blockId,
  }
  return json({
    batch: { ...batch, blockCount: 1 },
    events: [
      {
        id: 'event_1',
        batchId: 'b1',
        episodeId,
        sceneId: null,
        blockId: block.blockId,
        kind: 'update',
        beforeJson: JSON.stringify({ ...anchor, node: { ...block, text: beforeText } }),
        afterJson: JSON.stringify({ ...anchor, node: { ...block, text: afterText } }),
        sequence: 0,
        source: 'agent',
        batchStartedAt: batch.startedAt,
        instruction: '精简',
        agentMessageId: 'm1',
        toolName: 'update_block',
        revertOf: null,
      },
    ],
  })
}

/** Runtime + agent whose history endpoints answer with `events`. */
function renderWithBatch(events: () => Response, prepare: (session: ReturnType<typeof createTestRuntime>['session']) => void) {
  const runtime = createTestRuntime()
  const fetchFn = vi.fn<typeof fetch>(async (input) =>
    String(input).includes('/history/batches/b1/events') ? events() : json({ batches: [] }),
  )
  prepare(runtime.session)
  const agent: AgentClientConfig = { baseUrl: '/api', dramaId: 'dreamloom', fetchFn }
  return {
    runtime,
    ...render(
      <AppRuntimeContext.Provider value={{ ...runtime, agent }}>
        <ScriptView />
      </AppRuntimeContext.Provider>,
    ),
  }
}

/**
 * A single history batch whose block went from `beforeText` to `afterText`, with
 * the live session holding the after text. Selecting its bucket should render
 * the version at the bucket end and diff it against the version at the start.
 */
function renderWithHistoryDiff() {
  const runtime = createTestRuntime()
  const episodeId = runtime.session.getEpisodeIds()[0]!
  const blocks = runtime.session.getEpisodeBlocks(episodeId)
  const block = blocks[1]!
  const beforeText = '她推开窗户。'
  const afterText = '她轻轻推开窗。'
  runtime.session.setBlockText(block.blockId, afterText)
  const anchor = { episodeId, sceneId: null, afterBlockId: blocks[0]!.blockId }
  const summary = { ...batch, episodeId, blockCount: 1 }
  const event = {
    id: 'event_1',
    batchId: summary.id,
    episodeId,
    sceneId: null,
    blockId: block.blockId,
    kind: 'update' as const,
    beforeJson: JSON.stringify({ ...anchor, node: { ...block, text: beforeText } }),
    afterJson: JSON.stringify({ ...anchor, node: { ...block, text: afterText } }),
    sequence: 0,
    source: 'agent' as const,
    batchStartedAt: summary.startedAt,
    instruction: '精简',
    agentMessageId: 'm1',
    toolName: 'update_block',
    revertOf: null,
  }
  const fetchFn = vi.fn<typeof fetch>(async (input) => {
    const url = String(input)
    if (url.includes('/history/events')) return json({ events: [event], nextCursor: null })
    if (url.includes('/history/batches')) return json({ batches: [summary] })
    return new Response('not found', { status: 404 })
  })
  const agent: AgentClientConfig = { baseUrl: '/api', dramaId: 'dreamloom', fetchFn }
  return render(
    <AppRuntimeContext.Provider value={{ ...runtime, agent }}>
      <ScriptView />
    </AppRuntimeContext.Provider>,
  )
}

test('变更卡请求把活编辑器切进只读 diff 模式,按下鼠标即退出', async () => {
  const { container, runtime } = renderWithBatch(
    () => batchEventsResponse('她轻轻推开窗。', '她推开窗。'),
    // 实时文本等于批次写下的文本:装饰插件才会真的画出 diff。
    (session) =>
      session.setBlockText(session.getEpisodeBlocks(session.getEpisodeIds()[0]!)[1]!.blockId, '她轻轻推开窗。'),
  )
  const prose = () => container.querySelector('.ProseMirror')
  expect(prose()).toHaveAttribute('contenteditable', 'true')

  act(() => requestDiff('b1'))

  await waitFor(() => expect(prose()).toHaveAttribute('contenteditable', 'false'))
  await waitFor(() => expect(container.querySelectorAll('.dl-diff-insert').length).toBeGreaterThan(0))
  expect(toast.info).not.toHaveBeenCalled()
  // 卡片的「显示变更」已经承担提示与退出,编辑器上不再压一条提醒横幅。
  expect(screen.queryByTestId('script-diff-banner')).toBeNull()

  // jsdom 既没有布局也没有 `document.elementFromPoint`。补一个返回 null 的桩:
  // 退出后这次按下会落到 ProseMirror 的落点计算上(真实浏览器里同一路径会落光标),
  // 这里让它在 jsdom 里安全地返回"没有位置"。
  const elementFromPoint = vi.fn(() => null)
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: elementFromPoint })
  try {
    fireEvent.mouseDown(prose()!)
    await waitFor(() => expect(prose()).toHaveAttribute('contenteditable', 'true'))
    expect(elementFromPoint).toHaveBeenCalled()
  } finally {
    delete (document as { elementFromPoint?: unknown }).elementFromPoint
  }
  expect(container.querySelectorAll('.dl-diff-insert')).toHaveLength(0)
  // 退出只清 diff,不动文档。
  expect(
    runtime.session.getBlockText(
      runtime.session.getEpisodeBlocks(runtime.session.getEpisodeIds()[0]!)[1]!.blockId,
    ),
  ).toBe('她轻轻推开窗。')
})

test('隐藏变更请求会清掉行内 diff 并恢复编辑', async () => {
  const { container } = renderWithBatch(
    () => batchEventsResponse('她轻轻推开窗。', '她推开窗。'),
    (session) =>
      session.setBlockText(
        session.getEpisodeBlocks(session.getEpisodeIds()[0]!)[1]!.blockId,
        '她轻轻推开窗。',
      ),
  )
  const prose = () => container.querySelector('.ProseMirror')

  act(() => requestDiff('b1'))
  await waitFor(() => expect(prose()).toHaveAttribute('contenteditable', 'false'))
  expect(container.querySelectorAll('.dl-diff-insert').length).toBeGreaterThan(0)

  act(() => requestHideDiff('b1'))

  await waitFor(() => expect(prose()).toHaveAttribute('contenteditable', 'true'))
  expect(container.querySelectorAll('.dl-diff-insert')).toHaveLength(0)
  expect(container.querySelectorAll('[data-dl-diff="delete"]')).toHaveLength(0)
})

test('历史版本预览按上一版本 → 选中版本渲染字符级 diff', async () => {
  const { container } = renderWithHistoryDiff()

  fireEvent.click(screen.getByTestId('script-right-action-history'))
  fireEvent.click(await screen.findByTestId('dl-history-version'))

  await waitFor(() =>
    expect(container.querySelectorAll('.dl-diff-insert').length).toBeGreaterThan(0),
  )
  expect(container.querySelectorAll('[data-dl-diff="delete"]').length).toBeGreaterThan(0)
  expect(await screen.findByTestId('script-history-diff-summary')).toHaveTextContent(
    '1 个块有改动',
  )
  expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'false')
})

test('此后被手动改过的批次会明确提示,而不是显示一批"没变化"', async () => {
  const { container } = renderWithBatch(
    () => batchEventsResponse('她轻轻推开窗。', '她推开窗。'),
    (session) =>
      session.setBlockText(session.getEpisodeBlocks(session.getEpisodeIds()[0]!)[1]!.blockId, '用户后来改的'),
  )

  act(() => requestDiff('b1'))

  await waitFor(() =>
    expect(toast.info).toHaveBeenCalledWith('部分块此后已被修改,这些块的改动不会显示'),
  )
  // 装饰插件静默跳过文本已变的块,装饰数为 0 —— 这正是需要提示的原因。
  await waitFor(() => expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'false'))
  expect(container.querySelectorAll('.dl-diff-insert')).toHaveLength(0)
})

test('取不到批次事件时提示失败,不进入 diff 模式', async () => {
  const runtime = createTestRuntime()
  const fetchFn = vi.fn<typeof fetch>(async (input) =>
    String(input).includes('/history/batches/b1/events')
      ? new Response('boom', { status: 500 })
      : json({ batches: [] }),
  )
  const agent: AgentClientConfig = { baseUrl: '/api', dramaId: 'dreamloom', fetchFn }
  const { container } = render(
    <AppRuntimeContext.Provider value={{ ...runtime, agent }}>
      <ScriptView />
    </AppRuntimeContext.Provider>,
  )

  act(() => requestDiff('b1'))

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith('无法加载这批改动'))
  expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'true')
})

test('没有 agent 时请求被就地清掉,不会留给下一次挂载', async () => {
  // 无 agent 就拉不到批次事件:这个请求必须在这里作废,而不是悬着——
  // 悬着的请求会让下一次挂载(哪怕那会儿 agent 已在)突然进入 diff 模式。
  const agentless = renderWithRuntime(<ScriptView />)
  act(() => requestDiff('b1'))
  agentless.unmount()

  const fetchFn = vi.fn<typeof fetch>(async () => json({ batches: [] }))
  const { container } = renderWithAgent(fetchFn)

  expect(container.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'true')
  expect(fetchFn).not.toHaveBeenCalledWith(
    expect.stringContaining('/history/batches/b1/events'),
    expect.anything(),
  )
})

/** Reads the pending-selection store through its public hook. */
function SelectionProbe() {
  const selection = useSelectionContext()
  return (
    <div data-testid="dl-selection-probe">
      {selection
        ? `${selection.episodeId}|${selection.blockType ?? ''}|${selection.preview}|${selection.anchors.length}`
        : 'none'}
    </div>
  )
}

test('剧本选区变化发布成待发上下文，选区清空后撤下', async () => {
  const runtime = createTestRuntime()
  const { container } = render(
    <AppRuntimeContext.Provider value={runtime}>
      <ScriptView />
      <SelectionProbe />
    </AppRuntimeContext.Provider>,
  )
  const dom = await waitFor(() => {
    const element = container.querySelector<HTMLElement>('.ProseMirror')
    if (!element) throw new Error('editor not mounted yet')
    return element
  })
  expect(screen.getByTestId('dl-selection-probe')).toHaveTextContent('none')

  const snapshot = {
    blockId: 'block_002',
    blockType: 'action',
    from: 0,
    to: 4,
    text: '雨水顺着',
    rect: { left: 0, top: 0, width: 10, height: 10 },
    wholeBlock: false,
    crossBlock: false,
    anchors: [{ blockId: 'block_002', from: 0, to: 4 }],
  }
  // The bar host publishes snapshots as DOM events; retry until its listener
  // is attached (the editor instance mounts a tick after the DOM node).
  await waitFor(() => {
    act(() => {
      dom.dispatchEvent(
        new CustomEvent(SELECTION_CHANGE_EVENT, { detail: { selection: snapshot } }),
      )
    })
    expect(screen.getByTestId('dl-selection-probe')).toHaveTextContent(
      'episode_001|action|雨水顺着|1',
    )
  })

  act(() => {
    dom.dispatchEvent(new CustomEvent(SELECTION_CHANGE_EVENT, { detail: { selection: null } }))
  })
  expect(screen.getByTestId('dl-selection-probe')).toHaveTextContent('none')
})
