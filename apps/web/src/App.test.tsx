import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  createMemoryEntityStore,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import { DramaNotFoundError, DramaSnapshotInvalidError } from '@dreamloom/script-core'
import { App } from './App.js'
import { bootApp } from './boot.js'
import type { AppBoot } from './boot.js'
import { getStageSceneMetadata, LibraryError } from './stage/api.js'
import { getI18n, initI18n } from './i18n/index.js'
import type { AgentPluginCatalogView, AgentPlugins } from '../../desktop/src/agent-plugins-protocol.js'

vi.mock('./boot.js', () => ({
  bootApp: vi.fn(async (dramaId: string) => ({
    dramaId,
    session: createDramaSession({ ...seedFeatureFilm(), dramaId }),
    entityStore: createMemoryEntityStore(seedFeatureFilmEntities()),
    assetStore: {
      upload: async () => ({ assetId: 'asset_test' }),
      url: (assetId: string) => `/api/assets/${assetId}`,
    },
    persistence: {
      flush: async () => {},
      getStatus: () => ({ state: 'idle' }),
      dispose: () => {},
    },
    // App 在切剧/重试/卸载时拆掉上一次 boot;每个 boot 一份,便于断言。
    dispose: vi.fn(),
  })),
}))

vi.mock('./stage/api.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./stage/api.js')>(),
  getStageSceneMetadata: vi.fn(),
}))

beforeEach(async () => {
  location.hash = '#/dramas/dreamloom'
  localStorage.clear()
  // 固定 zh-CN(App 外壳与错误屏文案已迁入语言包,断言基于 zh 原文)。
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
  vi.mocked(bootApp).mockClear()
  vi.mocked(getStageSceneMetadata).mockReset()
})

test('在同一个自定义页面搜索并管理插件和技能', async () => {
  location.hash = '#/dramas'
  const user = userEvent.setup()
  const catalog: AgentPluginCatalogView = {
    releaseTag: 'skills-v0.1.0',
    plugins: [
      {
        id: 'forma', kind: 'skills+runtime', version: '1.3.0', description: '3D 建模',
        skills: [{ id: 'forma', group: 'system', version: '1.3.0' }],
        installedVersion: '1.2.0', updateAvailable: true,
      },
      {
        id: 'screenwriting', kind: 'skills-only', version: '1.2.0', description: '剧本创作',
        skills: [{ id: 'screenwriting', group: 'creative', version: '1.2.0' }],
      },
    ],
  }
  const install = vi.fn<AgentPlugins['install']>(async (id, version) => {
    catalog.plugins = catalog.plugins.map((entry) =>
      entry.id === id ? { ...entry, installedVersion: version ?? entry.version, updateAvailable: false } : entry,
    )
    if (id === 'screenwriting') catalog.catalogUnavailable = true
  })
  const list = vi.fn(async () => catalog)
  const remove = vi.fn<AgentPlugins['remove']>(async (id) => {
    catalog.plugins = catalog.plugins.filter((entry) => entry.id !== id)
    return true
  })
  const bridge: AgentPlugins = {
    list,
    install,
    remove,
  }
  window.dreamloomPlugins = bridge
  const app = render(<App />)
  try {
    const sidebar = within(document.querySelector<HTMLElement>('[data-app-sidebar]')!)
    const customize = sidebar.getByRole('button', { name: '自定义' })
    fireEvent.click(customize)
    const pluginPage = await screen.findByRole('main', { name: '插件' })
    const navigation = within(screen.getByRole('navigation', { name: '自定义' }))
    const installed = within(await screen.findByRole('list', { name: '已安装' }))
    expect(customize).toHaveAttribute('aria-current', 'page')
    expect(location.hash).toBe('#/customize')
    expect(navigation.getByRole('button', { name: '插件' })).toHaveAttribute('aria-current', 'page')
    expect(await installed.findByRole('button', { name: 'Forma 建模' })).toBeVisible()

    fireEvent.change(within(pluginPage).getByRole('searchbox', { name: '搜索插件' }), { target: { value: 'missing' } })
    expect(within(pluginPage).getByText('没有匹配的项目。')).toBeVisible()
    expect(within(pluginPage).queryByText('Forma 建模')).not.toBeInTheDocument()
    expect(installed.getByRole('button', { name: 'Forma 建模' })).toBeVisible()
    fireEvent.change(within(pluginPage).getByRole('searchbox'), { target: { value: '原创静态模型' } })
    expect(within(pluginPage).getByText('Forma 建模')).toBeVisible()

    const installedPlugin = installed.getByRole('button', { name: 'Forma 建模' })
    expect(within(pluginPage).queryByRole('button', { name: /移除/ })).not.toBeInTheDocument()
    fireEvent.click(installedPlugin)
    const pluginDetails = within(await screen.findByRole('main', { name: 'Forma 建模' }))
    expect(location.hash).toBe('#/customize/plugins/forma')
    expect(installedPlugin).toHaveAttribute('aria-current', 'page')
    expect(pluginDetails.getByRole('heading', { level: 1, name: 'Forma 建模' })).toBeVisible()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(pluginDetails.queryByRole('searchbox')).not.toBeInTheDocument()
    const examples = within(pluginDetails.getByRole('region', { name: '示例提示词' }))
    const example = '制作一盏带弯曲灯臂的低多边形街灯'
    expect(examples.getAllByRole('button')).toHaveLength(3)
    await user.click(examples.getByRole('button', { name: example }))
    expect(await navigator.clipboard.readText()).toBe(example)
    expect(pluginDetails.getByRole('heading', { name: '组件 2' })).toBeVisible()
    await user.click(pluginDetails.getByRole('button', { name: '管理 Forma 建模' }))
    await user.click(await screen.findByRole('menuitem', { name: '复制链接' }))
    expect(await navigator.clipboard.readText()).toBe(`${location.origin}${location.pathname}#/customize/plugins/forma`)
    fireEvent.click(pluginDetails.getByRole('button', { name: '更新 Forma 建模' }))
    expect(await pluginDetails.findByText('已安装 1.3.0')).toBeVisible()
    expect(pluginDetails.queryByRole('button', { name: '立即试用' })).not.toBeInTheDocument()
    expect(location.hash).toBe('#/customize/plugins/forma')
    fireEvent.click(pluginDetails.getByRole('button', { name: '插件' }))
    expect(await within(pluginPage).findByRole('searchbox', { name: '搜索插件' })).toHaveValue('原创静态模型')

    const readsBeforeSwitch = list.mock.calls.length
    const skills = navigation.getByRole('button', { name: '技能' })
    fireEvent.click(skills)
    const skillPage = await screen.findByRole('main', { name: '技能' })
    expect(skills).toHaveAttribute('aria-current', 'page')
    expect(location.hash).toBe('#/customize/skills')
    expect(list).toHaveBeenCalledTimes(readsBeforeSwitch)
    expect(within(skillPage).queryByText('Forma 建模')).not.toBeInTheDocument()
    fireEvent.change(within(skillPage).getByRole('searchbox'), { target: { value: 'screenwriting' } })
    fireEvent.click(await within(skillPage).findByRole('button', { name: '安装 剧本创作' }))
    expect(await within(skillPage).findByText('已安装 1.2.0')).toBeVisible()
    expect(within(skillPage).getByText(/暂时无法连接 DreamHorse Skills/)).toBeVisible()
    fireEvent.click(installed.getByRole('button', { name: '剧本创作' }))
    const skillDetails = within(await screen.findByRole('main', { name: '剧本创作' }))
    expect(location.hash).toBe('#/customize/skills/screenwriting')
    fireEvent.click(skillDetails.getByRole('button', { name: '设置' }))
    const settings = within(await screen.findByRole('dialog', { name: '设置' }))
    const removeButton = settings.getByRole('button', { name: '卸载' })
    fireEvent.click(removeButton)
    const confirmation = await screen.findByRole('alertdialog', { name: '卸载' })
    expect(within(confirmation).getByText('确定要从此设备移除 剧本创作 吗？')).toBeVisible()
    fireEvent.click(within(confirmation).getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(remove).not.toHaveBeenCalled()
    await user.click(skillDetails.getByRole('button', { name: '管理 剧本创作' }))
    await user.click(await screen.findByRole('menuitem', { name: '卸载' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '卸载' }))
    await screen.findByRole('main', { name: '技能' })
    expect(location.hash).toBe('#/customize/skills')
    await waitFor(() => expect(within(skillPage).queryByText('剧本创作')).not.toBeInTheDocument())
    expect(installed.queryByRole('button', { name: '剧本创作' })).not.toBeInTheDocument()
    expect(remove.mock.calls).toEqual([['screenwriting']])
    expect(install.mock.calls).toEqual([['forma', '1.3.0'], ['screenwriting', '1.2.0']])
    expect(bootApp).not.toHaveBeenCalled()
  } finally {
    app.unmount()
    delete window.dreamloomPlugins
  }
})

test('先显示本地插件目录，远端同步完成后更新列表', async () => {
  location.hash = '#/customize'
  const cached: AgentPluginCatalogView = {
    releaseTag: 'skills-v0.1.0',
    plugins: [{
      id: 'cached-plugin', kind: 'skills+runtime', version: '1.0.0', description: '本地插件简介',
      localizations: { 'zh-CN': { name: '本地插件' } }, skills: [], installedVersion: '1.0.0',
    }],
  }
  let resolveLatest!: (catalog: AgentPluginCatalogView) => void
  const latest = new Promise<AgentPluginCatalogView>((resolve) => { resolveLatest = resolve })
  const list = vi.fn<AgentPlugins['list']>((options) => options?.cacheOnly ? Promise.resolve(cached) : latest)
  window.dreamloomPlugins = { list, install: vi.fn(), remove: vi.fn() }
  const app = render(<App />)
  try {
    expect(screen.queryByText('正在读取目录…')).not.toBeInTheDocument()
    const page = within(await screen.findByRole('main', { name: '插件' }))
    expect(await page.findByText('本地插件')).toBeVisible()
    expect(page.queryByText('正在读取目录…')).not.toBeInTheDocument()
    expect(list.mock.calls).toEqual([[{ cacheOnly: true }], []])

    resolveLatest({
      releaseTag: 'skills-v0.2.0',
      plugins: [...cached.plugins, {
        id: 'remote-plugin', kind: 'skills+runtime', version: '1.0.0', description: '远端插件简介',
        localizations: { 'zh-CN': { name: '新插件' } }, skills: [],
      }],
    })
    expect(await page.findByText('新插件')).toBeVisible()
    expect(page.getByText('本地插件')).toBeVisible()
  } finally {
    app.unmount()
    delete window.dreamloomPlugins
  }
})

test('插件名和简介在列表与详情中使用当前语言，缺少译文时逐项回退到英语', async () => {
  location.hash = '#/customize/plugins/forma'
  window.dreamloomPlugins = {
    list: async () => ({
      plugins: [
        {
          id: 'forma', kind: 'skills+runtime', version: '1.3.0', description: '旧版建模简介',
          localizations: {
            en: { name: 'Forma Modeling', description: 'Build static models.' },
            'zh-CN': { name: 'Forma 三维建模' },
          },
          skills: [{ id: 'forma', group: 'system', version: '1.3.0' }],
        },
        {
          id: 'legacy-modeler', kind: 'skills+runtime', version: '1.0.0', description: 'A legacy modeler.',
          localizations: {
            en: { name: 'Legacy Modeler' },
            'zh-CN': { name: '旧版建模器', description: '创建可复用的场景模型。' },
          },
          skills: [{ id: 'legacy-modeler', group: 'system', version: '1.0.0' }],
        },
      ],
    }),
    install: vi.fn(),
    remove: vi.fn(),
  }
  const app = render(<App />)
  try {
    const detail = await screen.findByRole('main', { name: 'Forma 三维建模' })
    expect(within(detail).getByText('Build static models.')).toBeVisible()
    expect(within(detail).queryByRole('button', { name: /移除/ })).not.toBeInTheDocument()
    fireEvent.click(within(detail).getByRole('button', { name: '插件' }))
    expect(screen.getByText('创建可复用的场景模型。')).toBeVisible()

    await act(async () => { await getI18n().changeLanguage('en') })
    expect(screen.getByText('A legacy modeler.')).toBeVisible()
    fireEvent.click(await screen.findByRole('button', { name: 'Forma Modeling' }))
    expect(await screen.findByRole('main', { name: 'Forma Modeling' })).toBeVisible()

    await act(async () => { await getI18n().changeLanguage('ja') })
    expect(await screen.findByRole('main', { name: 'Forma Modeling' })).toBeVisible()
    expect(within(detail).getByText('Build static models.')).toBeVisible()
    expect(screen.queryByText('创建可复用的场景模型。')).not.toBeInTheDocument()
  } finally {
    app.unmount()
    delete window.dreamloomPlugins
  }
})

test.each([
  { hash: '#/plugins', title: '插件' },
  { hash: '#/skills', title: '技能' },
  { hash: '#/customize', title: '插件' },
  { hash: '#/customize/plugins/forma', title: '插件' },
  { hash: '#/customize/skills', title: '技能' },
])('在网页端直接打开 $hash 时提示使用桌面版', async ({ hash, title }) => {
  location.hash = hash
  await act(async () => { render(<App />) })
  const page = screen.getByRole('main', { name: title })
  expect(within(page).getByText('请在梦马桌面版管理插件和技能。')).toBeVisible()
  const sidebar = within(screen.getByRole('complementary'))
  expect(sidebar.queryByRole('button', { name: '自定义' })).not.toBeInTheDocument()
  expect(sidebar.queryByRole('button', { name: '插件' })).not.toBeInTheDocument()
  expect(sidebar.queryByRole('button', { name: '技能' })).not.toBeInTheDocument()
  expect(bootApp).not.toHaveBeenCalled()
})

/** 当前选中集行的 ⋯ 菜单触发按钮(每行都有,需按选中行限定)。 */
function currentEpisodeMenu() {
  const list = screen.getByRole('list', { name: '集列表' })
  const currentRow = within(list).getByRole('button', { current: 'page' }).closest('li')!
  return within(currentRow).getByRole('button', { name: '集操作' })
}

test.each([200, 1200])('剧目启动耗时 %i ms 时，Loading 显示至少一秒', async (bootDuration) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const boot = vi.mocked(bootApp).getMockImplementation()!
  let finishBoot!: () => void
  const pending = new Promise<void>((resolve) => { finishBoot = resolve })
  vi.mocked(bootApp).mockImplementationOnce(async (...args) => {
    await pending
    return boot(...args)
  })

  try {
    render(<App />)
    const loading = screen.getByRole('status')
    expect(loading).toHaveTextContent('正在加载项目…')
    expect(within(loading).getByText('Loading')).toBeVisible()
    const avatars = loading.querySelectorAll('img')
    expect(avatars).toHaveLength(1)
    expect(avatars[0]).toHaveAttribute('src', expect.stringMatching(/^\/agent-avatars\/agent-\d+\.svg$/))

    act(() => vi.advanceTimersByTime(bootDuration))
    await act(async () => { finishBoot() })
    if (bootDuration < 1000) {
      act(() => vi.advanceTimersByTime(999 - bootDuration))
      expect(loading).toBeInTheDocument()
      await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    }
    expect(screen.getByRole('navigation', { name: '项目模块导航' })).toBeInTheDocument()
    expect(loading).not.toBeInTheDocument()
  } finally {
    finishBoot()
    vi.useRealTimers()
  }
})

test('项目不存在时显示项目缺失提示', async () => {
  vi.mocked(bootApp).mockRejectedValueOnce(new DramaNotFoundError('dreamloom'))
  render(<App />)
  expect(await screen.findByText('项目不存在')).toBeInTheDocument()
  expect(screen.queryByText(/请确认本地服务已启动/)).not.toBeInTheDocument()
  // 已删除的剧目重试也没用,不给重试入口。
  expect(screen.queryByRole('button', { name: '重试' })).not.toBeInTheDocument()
})

test('存档损坏时提示「项目数据无法解析」', async () => {
  vi.mocked(bootApp).mockRejectedValueOnce(new DramaSnapshotInvalidError())
  render(<App />)
  expect(await screen.findByText('项目数据无法解析')).toBeInTheDocument()
})

test('连不上服务时可以重试,服务起来后无需刷新', async () => {
  vi.mocked(bootApp).mockRejectedValueOnce(new TypeError('Failed to fetch'))
  render(<App />)
  expect(await screen.findByText('无法连接服务')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  await waitFor(() => expect(vi.mocked(bootApp)).toHaveBeenCalledTimes(2))
  expect(await screen.findByRole('navigation', { name: '项目模块导航' })).toBeInTheDocument()
  expect(screen.queryByText('无法连接服务')).not.toBeInTheDocument()
})

test('网络失败时提示「无法连接服务」', async () => {
  vi.mocked(bootApp).mockRejectedValueOnce(new TypeError('Failed to fetch'))
  render(<App />)
  expect(await screen.findByText('无法连接服务')).toBeInTheDocument()
})

test('切换剧目时拆掉上一次 boot(旧 recorder 与其监听器)', async () => {
  render(<App />)
  expect(await screen.findByRole('navigation', { name: '项目模块导航' })).toBeInTheDocument()
  const firstBoot = await vi.mocked(bootApp).mock.results[0]!.value
  expect(firstBoot.dispose).not.toHaveBeenCalled()

  location.hash = '#/dramas/other'
  await waitFor(() => expect(firstBoot.dispose).toHaveBeenCalledTimes(1))
  // 新 boot 自己的 recorder 活着。
  const secondBoot = await vi.mocked(bootApp).mock.results[1]!.value
  expect(secondBoot.dispose).not.toHaveBeenCalled()
})

test('boot 在 effect 清理后才返回时立即拆掉,不交给 state', async () => {
  let resolveBoot: (value: AppBoot) => void = () => {}
  vi.mocked(bootApp).mockImplementationOnce(
    () => new Promise<AppBoot>((resolve) => { resolveBoot = resolve }),
  )
  render(<App />)
  await waitFor(() => expect(bootApp).toHaveBeenCalledTimes(1))

  // 第一次 boot 还没返回就切走剧目:返回后没人会用它,必须当场拆掉。
  location.hash = '#/dramas/other'
  await waitFor(() => expect(bootApp).toHaveBeenCalledTimes(2))

  const dispose = vi.fn()
  resolveBoot({ dispose } as unknown as AppBoot)
  await waitFor(() => expect(dispose).toHaveBeenCalledTimes(1))
})

test('渲染图标轨道三项并默认进入故事区', async () => {
  render(<App />)
  expect(await screen.findByRole('button', { name: '故事' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /^角色/ })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: /^布景/ })).toBeInTheDocument()
  expect(within(screen.getByRole('navigation', { name: '项目模块导航' })).getByRole('button', { name: '虚拟摄影棚' })).toBeInTheDocument()
})

test('旧 #/3d 地址重定向到全局 3D 场景目录', async () => {
  location.hash = '#/3d'
  render(<App />)
  await waitFor(() => expect(location.hash).toBe('#/stage'))
  expect(await screen.findByRole('heading', { name: '全局摄影棚素材库' })).toBeInTheDocument()
  expect(screen.queryByText('3D 场景即将上线')).not.toBeInTheDocument()
})

test('设置路由不会被重定向回剧目目录', async () => {
  location.hash = '#/settings'
  render(<App />)
  expect(await screen.findByRole('heading', { name: '设置' })).toBeInTheDocument()
  expect(location.hash).toBe('#/settings')
})

test('从工作区账号菜单进入设置', async () => {
  render(<App />)
  fireEvent.click(await screen.findByTestId('account-menu-trigger'))
  fireEvent.click(await screen.findByRole('menuitem', { name: /设置/ }))
  await waitFor(() => expect(location.hash).toBe('#/settings'))
  expect(await screen.findByRole('heading', { name: '设置' })).toBeInTheDocument()
})

test('从工作区点击媒体集后停留在对应门户', async () => {
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: '媒体集' }))

  await waitFor(() => expect(location.hash).toBe('#/media'))
  expect(await screen.findByRole('heading', { name: '媒体集', level: 1 })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '目录' })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: '所有项目', level: 1 })).not.toBeInTheDocument()
})

test('媒体集在素材和目录标签下显示对应的加载网格', async () => {
  let resolveLibrary!: (response: Response) => void
  const request = new Promise<Response>((resolve) => { resolveLibrary = resolve })
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    if (input === '/api/media-library?kind=all') return request
    return new Response(null, { status: 404 })
  }))
  try {
    location.hash = '#/media'
    await act(async () => { render(<App />) })
    expect(screen.getByRole('list', { name: '全部素材', busy: true })).toBeInTheDocument()
    expect(screen.getByText('正在加载媒体集…')).toHaveRole('status')

    fireEvent.click(screen.getByRole('button', { name: '目录' }))
    expect(screen.getByRole('list', { name: '目录', busy: true })).toBeInTheDocument()

    await act(async () => resolveLibrary(Response.json({
      directories: [{ id: 'sets', name: '参考素材' }],
      entries: [],
    })))
    expect(screen.getByRole('button', { name: /参考素材/ })).toBeInTheDocument()
    expect(screen.queryByRole('list', { busy: true })).not.toBeInTheDocument()
  } finally {
    vi.unstubAllGlobals()
  }
})

test('媒体集通过平铺目录打开套图并切换预览', async () => {
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    if (input === '/api/media-library?kind=all') return Response.json({
      directories: [{ id: 'sets', name: null }],
      entries: [
        { id: 'single', title: '港口雨巷', dramaId: 'harbor', dramaName: '雾港', directoryIds: [],
          members: [{ assetId: 'alley', role: null }] },
        { id: 'kit', title: '旧车站', dramaId: 'harbor', dramaName: '雾港', directoryIds: ['sets'],
          members: [{ assetId: 'station', role: 'main' }, { assetId: 'top', role: 'top_view' }] },
      ],
    })
    return new Response(null, { status: 404 })
  }))
  try {
    location.hash = '#/media'
    render(<App />)
    const singleAsset = await screen.findByRole('button', { name: '港口雨巷' })
    expect(singleAsset.closest('.grid')).toHaveClass(
      'grid',
      '[grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr))]',
    )
    fireEvent.click(screen.getByRole('button', { name: '目录' }))
    fireEvent.click(screen.getByRole('button', { name: /场景与道具/ }))
    expect(screen.getByRole('heading', { name: '场景与道具' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '港口雨巷' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /旧车站$/ }))
    const preview = screen.getByRole('dialog', { name: '旧车站' })
    expect(preview).toBe(screen.getByTestId('image-preview-overlay'))
    const strip = within(preview).getByRole('group', { name: '套组图片' })
    fireEvent.click(within(strip).getByRole('button', { name: '俯视图' }))
    expect(within(preview).getByRole('img', { name: '俯视图' })).toHaveAttribute('src', '/api/dramas/harbor/assets/top')
  } finally {
    vi.unstubAllGlobals()
  }
})

test('媒体集在素材和目录中显示视频首帧并打开播放器', async () => {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private readonly onIntersect: IntersectionObserverCallback) {}
    observe(target: Element) {
      const entry = { target, isIntersecting: true } as IntersectionObserverEntry
      this.onIntersect([entry], this as unknown as IntersectionObserver)
    }
    disconnect() {}
  })
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    if (input === '/api/media-library?kind=all') return Response.json({
      directories: [{ id: 'takes', name: '候选成片' }],
      entries: [
        { id: 'video', kind: 'video', title: '渡轮离岸', dramaId: 'harbor', dramaName: '雾港', directoryIds: ['takes'],
          members: [{ assetId: 'ferry-video' }] },
        { id: 'image', title: '渡轮甲板', dramaId: 'harbor', dramaName: '雾港', directoryIds: ['takes'],
          members: [{ assetId: 'ferry-deck' }] },
      ],
    })
    return new Response(null, { status: 404 })
  }))
  try {
    location.hash = '#/media'
    render(<App />)
    const videoUrl = '/api/dramas/harbor/assets/ferry-video'
    const imageUrl = '/api/dramas/harbor/assets/ferry-deck'
    const videoCard = await screen.findByRole('button', { name: '渡轮离岸' })
    expect(videoCard.querySelector('video')).toHaveAttribute('src', videoUrl + '#t=0.1')
    expect(videoCard.querySelector('img')).toBeNull()
    expect(screen.getByRole('button', { name: '渡轮甲板' }).querySelector('img')).toHaveAttribute('src', imageUrl)

    fireEvent.click(screen.getByRole('button', { name: '目录' }))
    const directory = screen.getByRole('button', { name: /候选成片/ })
    expect(directory.querySelector('video')).toHaveAttribute('src', videoUrl + '#t=0.1')
    expect(directory.querySelector('img')).toHaveAttribute('src', imageUrl)
    fireEvent.click(directory)
    fireEvent.click(screen.getByRole('button', { name: '渡轮离岸' }))
    const preview = screen.getByRole('dialog', { name: '渡轮离岸' })
    const player = preview.querySelector('video')
    expect(player).toHaveAttribute('src', videoUrl)
    expect(player).toHaveAttribute('controls')
    expect(screen.queryByTestId('image-preview-overlay')).not.toBeInTheDocument()
  } finally {
    vi.unstubAllGlobals()
  }
})

test('点击角色切换到角色区', async () => {
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: /^角色/ }))
  expect(await screen.findByTestId('characters-view')).toBeInTheDocument()
  expect(await screen.findByText('林萧')).toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/characters')
})

test('点击世界观切换到设定页并显示导航计数', async () => {
  render(<App />)
  const navigation = await screen.findByRole('button', { name: /^世界观/ })
  expect(navigation).toHaveTextContent('0')
  fireEvent.click(navigation)
  expect(await screen.findByTestId('worldbuilding-view')).toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/dreamloom/worldbuilding')
})

test('角色、布景、道具和世界观面板不重复显示导航标题与计数', async () => {
  render(<App />)

  for (const [label, viewId] of [
    ['角色', 'characters-view'],
    ['布景', 'sets-view'],
    ['道具', 'props-view'],
    ['世界观', 'worldbuilding-view'],
  ] as const) {
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${label}`) }))
    const view = await screen.findByTestId(viewId)
    expect(within(view).queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
  }
})

test('顶部剧本选择器打开后显示切换标题和菜单项', async () => {
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: '选择项目' }))
  expect(await screen.findByText('切换项目')).toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: '新建项目' })).toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: '查看所有项目' })).toBeInTheDocument()
  expect(screen.queryByRole('menuitem', { name: '创作起点' })).not.toBeInTheDocument()
})

test('顶部仅显示返回图标，点击回到剧本目录', async () => {
  render(<App />)
  expect(await screen.findByRole('button', { name: '选择项目' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '所有项目' })).not.toBeInTheDocument()
  expect(screen.queryByText('剧本创作')).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: '返回所有项目' }))
  expect(location.hash).toBe('#/dramas')
  await waitFor(() => {
    expect(screen.queryByRole('button', { name: '返回所有项目' })).not.toBeInTheDocument()
  })
  expect(screen.queryByRole('heading', { name: '所有项目' })).not.toBeInTheDocument()
})

test('剧目根路径直接进入剧本工作区', async () => {
  location.hash = '#/dramas/dreamloom'
  render(<App />)
  expect(await screen.findByTestId('script-view')).toBeInTheDocument()
})

test('显式 start 路径显示新建剧目引导', async () => {
  location.hash = '#/dramas/dreamloom/start'
  render(<App />)
  expect(await screen.findByTestId('writing-start-view')).toBeInTheDocument()
  expect(screen.getByTestId('start-script')).toBeInTheDocument()
  expect(screen.getByTestId('start-outline')).toBeInTheDocument()
})

test('未知 episode id 回退第一集并保留 drama ID', async () => {
  location.hash = '#/dramas/dreamloom/episodes/episode_404'
  render(<App />)
  // fixture 第一集标题 暗河,场景大纲渲染即视为回退成功。
  expect(await screen.findByTestId('script-view')).toBeInTheDocument()
  expect((await screen.findAllByText('旧货码头')).length).toBeGreaterThan(0)
})

test('集切换器:新建集并切换,删除后回退第一集,最后一集删除禁用', async () => {
  location.hash = '#/dramas/dreamloom/episodes/episode_001'
  render(<App />)
  expect(await screen.findByTestId('episode-switcher')).toBeInTheDocument()

  // fixture 只有一集:删除禁用。
  fireEvent.click(currentEpisodeMenu())
  expect(await screen.findByRole('menuitem', { name: '删除本集' })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  fireEvent.click(currentEpisodeMenu())

  // 新建集(侧栏顶部面板):导航到新集 hash。
  fireEvent.click(screen.getByRole('button', { name: '新建集' }))
  expect(location.hash).toMatch(/^#\/dramas\/dreamloom\/episodes\/episode_/)
  expect(location.hash).not.toBe('#/dramas/dreamloom/episodes/episode_001')

  // 点击行切换回第一集，等待 hashchange 更新选中态后再操作菜单。
  const firstEpisode = screen.getByRole('button', { name: '暗河' })
  fireEvent.click(firstEpisode)
  expect(location.hash).toBe('#/dramas/dreamloom/episodes/episode_001')
  await screen.findByRole('button', { name: '暗河', current: 'page' })
  // 选中态由 HookSidebar 拐角导轨表达;标题按钮使用常规字重。
  expect(firstEpisode.closest('li')).not.toHaveClass('bg-accent', 'text-accent-foreground')
  expect(firstEpisode).toHaveClass('font-normal', 'text-foreground')

  // 两集时删除可用。
  fireEvent.click(currentEpisodeMenu())
  expect(await screen.findByRole('menuitem', { name: '删除本集' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
  )
  fireEvent.click(currentEpisodeMenu())

  // 切到新建的「第 2 集」并删除,回退第一集。
  fireEvent.click(screen.getByRole('button', { name: '第 2 集' }))
  expect(location.hash).toMatch(/^#\/dramas\/dreamloom\/episodes\/episode_/)
  await screen.findByRole('button', { name: '第 2 集', current: 'page' })
  fireEvent.click(currentEpisodeMenu())
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除本集' }))
  fireEvent.click(await screen.findByRole('button', { name: '删除' }))
  expect(location.hash).toBe('#/dramas/dreamloom/episodes/episode_001')

  // 回到单集:删除再次禁用。
  fireEvent.click(currentEpisodeMenu())
  expect(await screen.findByRole('menuitem', { name: '删除本集' })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
})

test('角色徽章按全剧汇总(跨集合计)', async () => {
  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: /^角色/ }))
  const card = (await screen.findAllByText('林萧'))[0]!.closest('[data-testid^="entity-card-"]')!
  // fixture 基线:林萧 2 场 2 句(全部在第 1 集),徽章为纯数字。此用例锁定汇总口径入口已被
  // 切换——具体跨集增量由 core 的 computeDramaEntityStats 测试保证。
  expect(card).toHaveTextContent('2')
})

test('集切换器:行内重命名当前集,其他集保持可见,回车或失焦确认', async () => {
  location.hash = '#/dramas/dreamloom/episodes/episode_001'
  render(<App />)
  expect(await screen.findByTestId('episode-switcher')).toBeInTheDocument()
  // 造出第二集,重命名时另一集的行不应消失。
  fireEvent.click(screen.getByRole('button', { name: '新建集' }))
  expect(await screen.findByRole('button', { name: '暗河' })).toBeInTheDocument()
  // 等待 App 层路由(hashchange macrotask)把选中态落到新集。
  await screen.findByRole('button', { name: '第 2 集', current: 'page' })

  fireEvent.click(currentEpisodeMenu())
  fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
  const input = await screen.findByLabelText('集标题')
  expect(input).toHaveValue('第 2 集')
  // 重命名是行内的:其他集的行仍在,没有确认按钮,行尾的操作菜单也隐藏。
  expect(screen.getByRole('button', { name: '暗河' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '确定' })).not.toBeInTheDocument()
  expect(
    within(input.closest('li')!).queryByRole('button', { name: '集操作' }),
  ).not.toBeInTheDocument()

  // 失焦(点击输入框外部)即确认。
  fireEvent.change(input, { target: { value: '暗河·下' } })
  fireEvent.blur(input)
  expect(await screen.findByRole('button', { name: '暗河·下' })).toHaveAttribute(
    'aria-current',
    'page',
  )

  // 回车同样确认。
  fireEvent.click(currentEpisodeMenu())
  fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
  const input2 = await screen.findByLabelText('集标题')
  fireEvent.change(input2, { target: { value: '暗河·终' } })
  fireEvent.keyDown(input2, { key: 'Enter' })
  expect(await screen.findByRole('button', { name: '暗河·终' })).toBeInTheDocument()
})

test('场景编辑器先通过元数据解析 drama，再启动对应运行时', async () => {
  location.hash = '#/stage/scene_1'
  vi.mocked(getStageSceneMetadata).mockResolvedValue({
    id: 'scene_1',
    dramaId: 'w1',
    name: 'Scene One',
    scope: 'drama',
    revision: 3,
    createdAt: 100,
    updatedAt: 200,
  })
  render(<App />)

  await waitFor(() => expect(bootApp).toHaveBeenCalledWith('w1', fetch))
  expect(getStageSceneMetadata).toHaveBeenCalledWith(
    { baseUrl: '', dramaId: 'global' },
    'scene_1',
  )
  const metadataCall = vi.mocked(getStageSceneMetadata).mock.invocationCallOrder[0]!
  const bootCall = vi.mocked(bootApp).mock.invocationCallOrder[0]!
  expect(metadataCall).toBeLessThan(bootCall)
})

test.each(['stage', 'production/episode_001/scene_001'])('从全局摄影棚入口转到同剧目的 %s 时复用正在聊天的运行时', async (destination) => {
  location.hash = '#/stage/scene_1'
  vi.mocked(getStageSceneMetadata).mockResolvedValue({
    id: 'scene_1', dramaId: 'w1', name: 'Scene One', scope: 'drama', revision: 3, createdAt: 100, updatedAt: 200,
  })
  await act(async () => { render(<App />) })
  await waitFor(() => expect(bootApp).toHaveBeenCalledWith('w1', fetch))
  await act(async () => {
    location.hash = `#/dramas/w1/${destination}`
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(await screen.findByRole('navigation', { name: '项目模块导航' })).toBeInTheDocument()
  expect(bootApp).toHaveBeenCalledTimes(1)
})

test('未知场景 ID 显示未找到错误而不是全局场景目录', async () => {
  location.hash = '#/stage/scene_missing'
  vi.mocked(getStageSceneMetadata).mockRejectedValue(
    new LibraryError('not-found', 'scene not found', { status: 404 }),
  )
  render(<App />)

  expect(await screen.findByRole('heading', { name: '摄影棚场景不存在' })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: '全局摄影棚素材库' })).not.toBeInTheDocument()
  expect(bootApp).not.toHaveBeenCalled()
})

test('插件菜单直接下载摄影棚素材包分类到全局库', async () => {
  location.hash = '#/customize'
  window.dreamloomPlugins = { list: vi.fn(async () => ({ plugins: [] })), install: vi.fn(), remove: vi.fn() }
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input)
    if (url.endsWith('/api/stage-packs/mixamo/1.0.0/walk') && init?.method === 'POST') {
      return new Response(null, { status: 204 })
    }
    if (url.endsWith('/api/stage-packs/previews')) return Response.json({ packs: [{
      id: 'mixamo', version: '1.0.0', previewUrls: ['https://example.com/preview.webp'],
    }] })
    if (url.endsWith('/api/stage-packs')) return Response.json({ packs: [{
      id: 'mixamo', version: '1.0.0', name: 'Mixamo', kind: 'animation',
      categories: [{ id: 'walk', name: '走路', size: 1024, count: 1, installed: false }],
    }] })
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  const app = render(<App />)
  try {
    fireEvent.click(await screen.findByRole('button', { name: '摄影棚素材包' }))
    const page = within(await screen.findByRole('main', { name: '摄影棚素材包' }))
    expect(location.hash).toBe('#/customize/stage-packs')
    expect(page.queryByRole('combobox', { name: '选择剧目' })).not.toBeInTheDocument()
    fireEvent.click(await page.findByRole('button', { name: /Mixamo/ }))
    expect(location.hash).toBe('#/customize/stage-packs/mixamo')
    expect(await screen.findByRole('img', { name: 'Mixamo 1' })).toHaveAttribute('src', 'https://example.com/preview.webp')
    fireEvent.click(screen.getByRole('button', { name: '下载摄影棚素材包' }))
    const dialog = within(await screen.findByRole('dialog'))
    fireEvent.click(await dialog.findByRole('checkbox', { name: /走路/ }))
    fireEvent.click(dialog.getByRole('button', { name: '下载所选内容' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/stage-packs/mixamo/1.0.0/walk'),
      expect.objectContaining({ method: 'POST' }),
    ))
    expect(await dialog.findByText('已下载')).toBeInTheDocument()
  } finally {
    app.unmount()
    vi.unstubAllGlobals()
    delete window.dreamloomPlugins
  }
})
