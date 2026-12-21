import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { createDramaSession } from '@dreamloom/script-core'
import type { Prop, PropId } from '@dreamloom/script-core'
import { AppShell } from './AppShell.js'
import { AppRuntimeContext } from '../runtime.js'
import { createTestRuntime } from '../../test/helpers.js'
import {
  createDrama,
  deleteDrama,
  getWritingEntry,
  listDramas,
  renameDrama,
} from '../dramas/api.js'
import { initI18n } from '../i18n/index.js'
import type { DesktopUpdateState } from '../../../desktop/src/update-protocol.js'

vi.mock('../dramas/api.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../dramas/api.js')>(),
  listDramas: vi.fn(),
  renameDrama: vi.fn(),
  createDrama: vi.fn(),
  deleteDrama: vi.fn(),
  getWritingEntry: vi.fn(),
}))
vi.mock('../agent/PiChat.js', () => ({ PiChat: () => null }))

const drama = { id: 'dreamloom', name: '暗河', createdAt: 1 }
beforeEach(async () => {
  location.hash = '#/dramas'
  localStorage.clear()
  // 固定 zh-CN(AppShell 文案已迁入语言包,断言基于 zh 原文)。
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
  vi.mocked(listDramas).mockResolvedValue([drama])
  vi.mocked(getWritingEntry).mockResolvedValue(null)
  vi.mocked(createDrama).mockReset()
})

test('replaces the busy project catalog with project cards when the request resolves', async () => {
  let resolveCatalog!: (items: (typeof drama)[]) => void
  vi.mocked(listDramas).mockReturnValueOnce(new Promise((resolve) => { resolveCatalog = resolve }))
  await act(async () => { render(<AppShell />) })

  const catalog = screen.getByRole('list', { name: '项目卡片列表', busy: true })
  expect(screen.getByText('正在加载项目…')).toHaveRole('status')
  expect(within(catalog).queryByRole('listitem')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '新建项目' })).not.toBeInTheDocument()

  await act(async () => resolveCatalog([drama]))

  const loadedCatalog = screen.getByRole('list', { name: '项目卡片列表', busy: false })
  expect(within(loadedCatalog).getByRole('button', { name: '打开项目 暗河' })).toBeInTheDocument()
  expect(screen.queryByText('正在加载项目…')).not.toBeInTheDocument()
})

test('shows the desktop update above the avatar and tracks the download', async () => {
  let emit: (state: DesktopUpdateState) => void = () => {}
  const start = vi.fn(async () => {})
  const unsubscribe = vi.fn()
  window.dreamloomUpdate = {
    getState: async () => ({ status: 'available', version: '0.2.2' }),
    start,
    onState: (listener) => { emit = listener; return unsubscribe },
  }
  const app = render(<AppShell />)
  try {
    const update = await screen.findByRole('button', { name: '下载更新 0.2.2' })
    const avatar = screen.getByTestId('account-menu-trigger')
    expect(update.compareDocumentPosition(avatar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(update)
    expect(start).toHaveBeenCalledExactlyOnceWith('0.2.2')

    act(() => emit({ status: 'downloading', version: '0.2.2', percent: 42 }))
    const progress = screen.getByRole('progressbar', { name: '正在下载更新 0.2.2' })
    expect(progress).toHaveAttribute('aria-valuenow', '42')
    expect(progress).toHaveTextContent('42%')

    act(() => emit({ status: 'installing', version: '0.2.2' }))
    expect(screen.getByRole('status', { name: '正在安装更新 0.2.2' })).toBeInTheDocument()
    expect(start).toHaveBeenCalledOnce()
  } finally {
    app.unmount()
    delete window.dreamloomUpdate
  }
  expect(unsubscribe).toHaveBeenCalledOnce()
})

test('opens settings when the native application menu requests it', async () => {
  let openSettings = () => {}
  const unsubscribe = vi.fn()
  const onOpenSettings = vi.fn((listener: () => void) => {
    openSettings = listener
    return unsubscribe
  })
  window.dreamloomAppNavigation = {
    onOpenSettings,
  }
  const app = render(<AppShell />)
  try {
    await waitFor(() => expect(onOpenSettings).toHaveBeenCalledOnce())
    act(() => openSettings())
    await waitFor(() => expect(location.hash).toBe('#/settings'))
  } finally {
    app.unmount()
    delete window.dreamloomAppNavigation
  }
  expect(unsubscribe).toHaveBeenCalledOnce()
})

test.each([
  { label: '电影', medium: 'film', entry: 'start', options: {} },
  { label: '互动影游', medium: 'interactive', entry: 'script', options: { aspectRatio: '16:9' } },
] as const)('新建项目时可选择$label并进入对应工作区', async ({ label, medium, entry, options }) => {
  const project = { id: 'train', name: '雾中列车', medium, createdAt: 2 }
  vi.mocked(createDrama).mockResolvedValue(project)
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)

  fireEvent.click(await screen.findByRole('button', { name: '新建项目' }))
  expect(screen.getByRole('button', { name: '剧集' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'false')

  const nameInput = screen.getByLabelText('项目名称')
  expect(nameInput).toHaveAttribute('autocomplete', 'off')
  expect(nameInput).toHaveAttribute('autocorrect', 'off')
  expect(nameInput).toHaveAttribute('spellcheck', 'false')
  fireEvent.change(nameInput, { target: { value: project.name } })
  fireEvent.click(screen.getByRole('button', { name: label }))
  expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true')
  fireEvent.click(screen.getByRole('button', { name: '下一步' }))
  expect(screen.getByRole('button', { name: '上一步' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '创建并进入' }))

  await waitFor(() => expect(createDrama).toHaveBeenCalledWith(project.name, medium, 'zh-CN', options))
  await waitFor(() => expect(location.hash).toBe(`#/dramas/${project.id}/${entry}`))
})

test('从剧目库打开时恢复上次写作工作区', async () => {
  vi.mocked(getWritingEntry).mockResolvedValue('script')
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)

  fireEvent.click(await screen.findByRole('button', { name: '打开项目 暗河' }))

  await waitFor(() => expect(location.hash).toBe('#/dramas/dreamloom/script'))
  expect(getWritingEntry).toHaveBeenCalledWith('dreamloom')
})

test('尚无写作入口的旧剧目从剧目库打开时直接进入剧本', async () => {
  vi.mocked(getWritingEntry).mockResolvedValue(null)
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)

  fireEvent.click(await screen.findByRole('button', { name: '打开项目 暗河' }))

  await waitFor(() => expect(location.hash).toBe('#/dramas/dreamloom/script'))
})

test('rename updates the catalog and the drama selector from the same state', async () => {
  vi.mocked(renameDrama).mockResolvedValue({ ...drama, name: '新暗河' })
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)
  fireEvent.click(await screen.findByRole('button', { name: '项目 暗河 操作' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
  const renameInput = screen.getByLabelText('项目名称')
  expect(renameInput).toHaveAttribute('autocomplete', 'off')
  expect(renameInput).toHaveAttribute('autocorrect', 'off')
  expect(renameInput).toHaveAttribute('spellcheck', 'false')
  fireEvent.change(renameInput, { target: { value: '新暗河' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  fireEvent.click(await screen.findByRole('button', { name: '打开项目 新暗河' }))
  expect(await screen.findByRole('button', { name: '新暗河' })).toBeInTheDocument()
})

test('sets the language for a legacy drama from its catalog card', async () => {
  render(<AppShell />)
  const user = userEvent.setup()
  const actions = await screen.findByRole('button', { name: '项目 暗河 操作' })
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    new Response(JSON.stringify({ ...drama, primaryLanguage: 'fr' }), { status: 200 }),
  )
  try {
    await user.click(actions)
    await user.click(await screen.findByRole('menuitem', { name: '修改语言' }))
    const picker = screen.getByRole('combobox', { name: '语言' })
    expect(picker).toHaveTextContent('选择语言')
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
    await user.click(picker)
    await user.click(await screen.findByRole('option', { name: 'Français' }))
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledWith('/api/dramas/dreamloom', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ primaryLanguage: 'fr' }),
    })
    await user.click(actions)
    await user.click(await screen.findByRole('menuitem', { name: '修改语言' }))
    expect(screen.getByRole('combobox', { name: '语言' })).toHaveTextContent('Français')
  } finally {
    fetchMock.mockRestore()
  }
})

test('applying a new language in the workspace localizes the next episode title', async () => {
  location.hash = '#/dramas/dreamloom/episodes/episode_001'
  const runtime = createTestRuntime()
  runtime.session = createDramaSession(runtime.session.exportSnapshot(), 'ja')
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)
  const user = userEvent.setup()
  const dramaSelector = await within(screen.getByRole('banner')).findByRole('button', { name: '暗河' })
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    new Response(JSON.stringify({ ...drama, primaryLanguage: 'fr' }), { status: 200 }),
  )
  try {
    await user.click(dramaSelector)
    await user.click(await screen.findByRole('menuitem', { name: '语言' }))
    const picker = screen.getByRole('combobox', { name: '语言' })
    expect(picker).toHaveTextContent('日本語')
    await user.click(picker)
    await user.click(await screen.findByRole('option', { name: 'Français' }))
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await user.click(screen.getByTestId('episode-create'))
    expect(await screen.findByText('Épisode 2')).toBeInTheDocument()
  } finally {
    fetchMock.mockRestore()
  }
})

test('DreamHorse 图标与返回箭头水平居中，hover 不改变背景', async () => {
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)
  await screen.findByRole('button', { name: '打开项目 暗河' })

  const logo = screen.getByRole('button', { name: '梦马 · 项目库' })
  expect(logo.parentElement).toHaveClass('pt-1')
  expect(logo).toHaveClass('size-10')
  expect(logo).not.toHaveClass('hover:bg-sidebar-accent')
})

test('剧目选择器无边框,hover 仅背景高亮且宽度适应文字', async () => {
  location.hash = '#/dramas/dreamloom'
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)

  const trigger = await within(screen.getByRole('banner')).findByRole('button', { name: '暗河' })
  expect(trigger).toHaveClass('hover:bg-sidebar-accent', 'hover:text-foreground')
  expect(trigger).not.toHaveClass('flex-1', 'border-transparent', 'hover:border-input', 'aria-expanded:border-input', 'justify-between')
})

test('剧目选择器不显示下拉箭头', async () => {
  location.hash = '#/dramas/dreamloom'
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)

  const trigger = await within(screen.getByRole('banner')).findByRole('button', { name: '暗河' })
  expect(trigger.querySelector('svg')).toBeNull()
})

test('剧目名称和模块导航使用调整后的字号与字重', async () => {
  location.hash = '#/dramas/dreamloom'
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)

  const banner = screen.getByRole('banner')
  const trigger = await within(banner).findByRole('button', { name: '暗河' })
  expect(trigger).toHaveClass('text-sm', 'font-semibold')

  const moduleNav = screen.getByRole('navigation', { name: '项目模块导航' })
  expect(within(moduleNav).getByRole('button', { name: '故事' })).toHaveClass('text-xs')
})

test('项目名称区使用工作区侧栏宽度并保留与模块导航的分隔线', async () => {
  location.hash = '#/dramas/dreamloom'
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)

  const trigger = await within(screen.getByRole('banner')).findByRole('button', { name: '暗河' })
  const selectorPanel = trigger.parentElement
  expect(selectorPanel).toHaveClass('w-(--workspace-sidebar-width)', 'shrink-0', 'border-r', 'border-border')
  expect(selectorPanel?.nextElementSibling).toBe(screen.getByRole('navigation', { name: '项目模块导航' }))
})

test('创作起点隐藏顶部模块导航', async () => {
  location.hash = '#/dramas/dreamloom/start'
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)

  await screen.findByTestId('writing-start-view')
  expect(screen.queryByRole('navigation', { name: '项目模块导航' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: '返回所有项目' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '暗河' })).toBeInTheDocument()
})

test('剧本右侧栏从顶部 Panel 下方展开', async () => {
  location.hash = '#/dramas/dreamloom/episodes/episode_001'
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)

  const banner = screen.getByRole('banner')
  await screen.findByTestId('script-view')
  const slot = document.querySelector('[data-info-panel-slot]')
  expect(slot).not.toBeNull()
  expect(banner.nextElementSibling).toContainElement(slot as HTMLElement)
})

const PROP_WATCH: Prop = { id: 'prop_watch' as PropId, name: '旧怀表', category: '随身物品', createdAt: 0 }
const PROP_TICKET: Prop = { id: 'prop_ticket' as PropId, name: '褪色戏票', createdAt: 0 }

test('⌘, opens the settings route', async () => {
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)
  fireEvent.keyDown(window, { key: ',', metaKey: true })
  await screen.findByRole('heading', { name: '设置' })
  expect(location.hash).toBe('#/settings')
})

test('切到制片时单独提示内容加载，位置读取完即显示画布', async () => {
  location.hash = '#/dramas/dreamloom'
  let finishLoading!: (position: null) => void
  const pending = new Promise<null>((resolve) => { finishLoading = resolve })
  const runtime = {
    ...createTestRuntime(),
    productionPosition: { load: () => pending, save: vi.fn() },
  }
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)

  const navigation = await screen.findByRole('navigation', { name: '项目模块导航' })
  fireEvent.click(within(navigation).getByRole('button', { name: '制片' }))
  expect(navigation).toBeVisible()
  expect(within(screen.getByRole('main')).getByText('加载中…')).toBeVisible()
  expect(screen.queryByText('Loading', { exact: true })).not.toBeInTheDocument()

  await act(async () => { finishLoading(null) })
  expect(screen.getByTestId('production-view')).toBeInTheDocument()
})

test('道具导航展示实时数量并打开道具库', async () => {
  const runtime = createTestRuntime()
  act(() => {
    runtime.entityStore.deleteProp('prop_001' as PropId)
    runtime.entityStore.upsertProp(PROP_WATCH)
    runtime.entityStore.upsertProp(PROP_TICKET)
  })
  location.hash = '#/dramas/dreamloom'
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)

  const propsButton = await screen.findByRole('button', { name: '道具 2' })
  fireEvent.click(propsButton)
  expect(await screen.findByTestId('props-view')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '道具 2' })).toHaveAttribute('aria-current', 'page')

  // 新增/删除道具后数量实时更新，导航与视图不重挂。
  act(() => runtime.entityStore.upsertProp({ id: 'prop_lantern' as PropId, name: '纸灯笼', createdAt: 0 }))
  expect(screen.getByRole('button', { name: '道具 3' })).toBe(propsButton)
  act(() => runtime.entityStore.deleteProp('prop_watch' as PropId))
  expect(screen.getByRole('button', { name: '道具 2' })).toBe(propsButton)
  expect(screen.getByTestId('props-view')).toBeInTheDocument()
})

test('deletes a drama from the catalog after typing its name', async () => {
  vi.mocked(deleteDrama).mockResolvedValue(undefined)
  const runtime = createTestRuntime()
  render(<AppRuntimeContext.Provider value={runtime}><AppShell /></AppRuntimeContext.Provider>)

  fireEvent.click(await screen.findByRole('button', { name: '项目 暗河 操作' }))
  fireEvent.click(await screen.findByTestId('script-delete-item'))
  fireEvent.change(screen.getByTestId('script-delete-input'), { target: { value: '暗河' } })
  fireEvent.click(screen.getByTestId('script-delete-confirm'))

  await waitFor(() =>
    expect(screen.queryByRole('button', { name: '打开项目 暗河' })).not.toBeInTheDocument(),
  )
  expect(deleteDrama).toHaveBeenCalledWith('dreamloom')
})
