import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ThemeProvider } from 'next-themes'
import {
  createMemoryEntityStore,
  createDramaSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import type { ProductionRoll, StageSceneDocument } from '@dreamloom/script-core'
import type { WorkbenchViewportProps, WorkbenchExport, WorkbenchTheme } from '@dreamerbird/workbench'
import { setWorkbenchLocale } from '@dreamerbird/workbench'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AGENT_OPEN_EVENT } from '../agent/prompt-request.js'
import { LOCAL_ACCOUNT } from '../account/api.js'
import { AppShell } from '../components/AppShell.js'
import { ThemeToggle } from '../components/ThemeToggle.js'
import { getI18n } from '../i18n/index.js'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { listStageScenes, publishStageScene } from '../stage/api.js'
import { StageEditorView } from './StageEditorView.js'
import { DramaStageView } from './DramaStageView.js'

vi.mock('../stage/stageObjectNames.js', () => ({
  useStageObjectNames: vi.fn(),
}))

type StudioConfig = {
  project: string
  ui: { locale: string; portalContainer: HTMLElement; theme?: WorkbenchTheme }
  state: { initialState: unknown; onStateChange: (content: unknown) => Promise<void> }
  onSaveExport?: (output: WorkbenchExport) => Promise<void>
  onSceneClosed?: (event: { projectId: string }) => void
}

const camera = vi.hoisted(() => {
  const state = {
    boot: undefined as StudioConfig | undefined,
    themeAtBoot: null as string | null,
    history: [] as StudioConfig[],
    flushState: vi.fn(),
    setReadOnly: vi.fn(async () => {}),
    applySceneState: vi.fn(),
    hasTemporaryChanges: vi.fn(),
    dispose: vi.fn(),
    reset: vi.fn(),
  }
  state.reset.mockImplementation(async () => { state.boot = undefined })
  return state
})

vi.mock('@dreamerbird/workbench', () => ({
  WorkbenchViewport: ({ project, onCloseScene, headerActions }: Pick<WorkbenchViewportProps, 'onCloseScene' | 'headerActions'> & { project: { id: string } }) => (
    <div data-testid="camera-scene">
      {project.id}
      {headerActions}
      {onCloseScene && <button onClick={onCloseScene}>退出场景</button>}
    </div>
  ),
  useWorkbench: (config: StudioConfig) => {
    if (!camera.boot) {
      camera.boot = config
      camera.themeAtBoot = config.ui.portalContainer.getAttribute('data-theme')
      camera.history.push(config)
    }
    return {
      ready: true,
      error: undefined,
      sceneProps: {
        project: { id: camera.boot.project },
        onCloseScene: config.onSceneClosed && (() => config.onSceneClosed?.({ projectId: config.project })),
      },
      flushState: camera.flushState,
      setReadOnly: camera.setReadOnly,
      applySceneState: camera.applySceneState,
      hasTemporaryChanges: camera.hasTemporaryChanges,
    }
  },
  setWorkbenchLocale: vi.fn(),
  registerModelPicker: vi.fn(),
  unregisterModelPicker: vi.fn(),
  resetWorkbench: camera.reset,
  disposeWorkbench: camera.dispose,
}))

vi.mock('../stage/api.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../stage/api.js')>(),
  listStageScenes: vi.fn(),
  publishStageScene: vi.fn(),
}))

const scenes: Record<string, StageSceneDocument> = {
  scene_A: {
    id: 'scene_A', dramaId: 'w1', name: 'Scene A', scope: 'drama',
    revision: 1, createdAt: 100, updatedAt: 100, state: { scene: 'A' },
    stateVersion: 1, libraryEntryIds: [],
  },
  scene_B: {
    id: 'scene_B', dramaId: 'w1', name: 'Scene B', scope: 'drama',
    revision: 4, createdAt: 200, updatedAt: 200, state: { scene: 'B' },
    stateVersion: 1, libraryEntryIds: [],
  },
}

const runtime: AppRuntime = {
  dramaId: 'w1',
  session: createDramaSession({ ...seedFeatureFilm(), dramaId: 'w1' }),
  entityStore: createMemoryEntityStore(seedFeatureFilmEntities()),
  assetStore: {
    upload: async () => ({ assetId: 'asset_test' }),
    url: (assetId) => `/api/assets/${assetId}`,
  },
  persistence: {
    flush: async () => {},
    getStatus: () => ({ state: 'idle' }),
    dispose: () => {},
  },
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

function editor(sceneId: string) {
  return (
    <AppRuntimeContext.Provider value={runtime}>
      <StageEditorView sceneId={sceneId} />
    </AppRuntimeContext.Provider>
  )
}

const fetchScene = vi.fn<typeof fetch>()
let sockets: TestSocket[] = []

class TestSocket extends EventTarget {
  constructor() {
    super()
    sockets.push(this)
  }

  close() {}

  notify(revision: number, commitId?: string) {
    this.dispatchEvent(new MessageEvent('message', {
      data: JSON.stringify({ type: 'stage.scene.changed', revision, commitId }),
    }))
  }
}

function sceneResponse(scene: StageSceneDocument) {
  return Response.json({ scene }, { headers: { etag: `"${scene.revision}"` } })
}

function savedResponse(revision: number) {
  return new Response(null, { status: 204, headers: { etag: `"${revision}"` } })
}

beforeEach(() => {
  vi.clearAllMocks()
  camera.boot = undefined
  camera.themeAtBoot = null
  camera.history = []
  camera.flushState.mockReset().mockResolvedValue(undefined)
  camera.hasTemporaryChanges.mockReset().mockReturnValue(false)
  camera.dispose.mockReset().mockResolvedValue(undefined)
  camera.reset.mockClear()
  sockets = []
  vi.stubGlobal('WebSocket', TestSocket)
  vi.stubGlobal('fetch', fetchScene)
  fetchScene.mockReset().mockImplementation(async (input, init) => {
    if (input === '/api/media-library/directories') {
      return Response.json({ directories: [{ id: 'reference', name: '镜头参考' }, { id: 'preview', name: '预览素材' }] })
    }
    const scene = scenes[String(input).split('/').at(-1)!]!
    return init?.method === 'PATCH' ? savedResponse(scene.revision + 1) : sceneResponse(scene)
  })
  vi.mocked(listStageScenes).mockResolvedValue([scenes.scene_A!])
  vi.mocked(publishStageScene).mockResolvedValue(scenes.scene_A!)
})

afterEach(() => vi.unstubAllGlobals())

test('the stage applies the host theme before boot and updates the open editor', async () => {
  const storageKey = 'stage-editor-test-theme'
  const view = render(
    <ThemeProvider attribute="data-test-theme" defaultTheme="dark" enableColorScheme={false} storageKey={storageKey}>
      <ThemeToggle />
      {editor('scene_A')}
    </ThemeProvider>,
  )

  try {
    const scene = await screen.findByTestId('camera-scene')
    const portal = screen.getByTestId('stage-editor')
    expect(camera.boot?.ui.portalContainer).toBe(portal)
    expect(camera.themeAtBoot).toBe('dark')
    expect(portal).toHaveAttribute('data-theme', 'dark')
    expect(camera.boot?.ui.theme).toMatchObject({
      surface: 'var(--card)',
      raisedSurface: 'var(--popover)',
      text: 'var(--foreground)',
    })

    fireEvent.click(screen.getByTestId('theme-toggle'))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: getI18n().t('shell.account.theme.light') }))
    expect(portal).toHaveAttribute('data-theme', 'light')
    expect(screen.getByTestId('camera-scene')).toBe(scene)
    expect(camera.dispose).not.toHaveBeenCalled()
  } finally {
    view.unmount()
    localStorage.removeItem(storageKey)
    document.documentElement.removeAttribute('data-test-theme')
  }
})

test('the stage opens in the app language and follows language changes', async () => {
  const i18n = getI18n()
  const previous = i18n.language
  try {
    await i18n.changeLanguage('ja')
    render(editor('scene_A'))
    await screen.findByTestId('camera-scene')
    expect(camera.boot?.ui.locale).toBe('ja')
    await act(async () => { await i18n.changeLanguage('fr') })
    expect(setWorkbenchLocale).toHaveBeenLastCalledWith('fr')
  } finally {
    await act(async () => { await i18n.changeLanguage(previous) })
  }
})

test('opening the stage reuses the boot loading time and prepares the editor before the overlay clears', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const previousHash = location.hash
  location.hash = '#/stage/scene_A'
  const scene = deferred<Response>()
  fetchScene.mockImplementation(async (input) => {
    const url = String(input)
    if (url.endsWith('/scenes3d/scene_A')) return scene.promise
    if (url.endsWith('/account')) return Response.json(LOCAL_ACCOUNT)
    if (url.endsWith('/dramas')) return Response.json({ dramas: [] })
    return new Response(null, { status: 404 })
  })
  const timing = { startedAt: performance.now() - 600 }
  const view = render(
    <AppRuntimeContext.Provider value={runtime}>
      <AppShell stageLoadingTiming={timing} />
    </AppRuntimeContext.Provider>,
  )

  try {
    const loading = screen.getByText('Loading', { exact: true })
    await act(async () => {
      await import('./StageEditorView.js')
      scene.resolve(sceneResponse(scenes.scene_A!))
    })
    expect(screen.getByTestId('camera-scene')).toBeInTheDocument()
    expect(loading).toBeVisible()

    act(() => vi.advanceTimersByTime(399))
    expect(loading).toBeVisible()
    act(() => vi.advanceTimersByTime(1))
    expect(loading).not.toBeInTheDocument()
  } finally {
    view.unmount()
    location.hash = previousHash
    vi.useRealTimers()
  }
})

test.each(['#/stage/scene_A', '#/dramas/w1/stage/scene_A'])(
  '从 %s 打开的摄影棚可退出到剧目场景列表',
  async (stageHash) => {
    const previousHash = location.hash
    location.hash = stageHash
    const view = render(editor('scene_A'))
    try {
      fireEvent.click(await screen.findByRole('button', { name: '退出场景' }))
      expect(location.hash).toBe('#/dramas/w1/stage')
    } finally {
      view.unmount()
      history.replaceState(history.state, '', previousHash || location.pathname)
    }
  },
)

test.each([
  { kind: 'image', name: '导出图片', fileName: 'frame.png', assetType: 'production_image' },
  { kind: 'video', name: '导出视频', fileName: 'take.webm', assetType: 'production_video' },
] as const)('独立打开的摄影棚可选目录保存 $kind 到媒体库', async ({ kind, name, fileName, assetType }) => {
  const upload = vi.fn(async () => ({ assetId: 'studio_export_asset' }))
  render(
    <AppRuntimeContext.Provider value={{ ...runtime, assetStore: { ...runtime.assetStore, upload } }}>
      <StageEditorView sceneId="scene_A" />
    </AppRuntimeContext.Provider>,
  )
  await screen.findByTestId('camera-scene')
  const { saved } = exportStageMedia(kind)
  const choices = await screen.findByRole('dialog', { name })
  expect(within(choices).queryByRole('button', { name: '导出到制片画布' })).toBeNull()
  expect(within(choices).getByRole('button', { name: '保存到本地' })).toBeEnabled()
  expect(within(choices).getByRole('button', { name: '添加到 Agent 对话' })).toBeEnabled()
  fireEvent.click(within(choices).getByRole('button', { name: '保存到媒体库' }))
  const dialog = await screen.findByRole('dialog', { name: '保存到媒体库' })
  expect(within(dialog).queryByText(fileName)).not.toBeInTheDocument()
  expect(screen.queryByRole('dialog', { name })).not.toBeInTheDocument()
  expect(upload).not.toHaveBeenCalled()
  const referenceDirectory = await within(dialog).findByRole('button', { name: '镜头参考' })
  if (kind === 'video') fireEvent.click(referenceDirectory)
  fetchScene.mockResolvedValueOnce(Response.json({ id: 'media_entry' }, { status: 201 }))
  fireEvent.click(within(dialog).getByRole('button', { name: '确认收录' }))
  await act(async () => { await saved })

  expect(upload).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), assetType)
  expect(fetchScene).toHaveBeenLastCalledWith('/api/dramas/w1/media-library', expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({
      title: fileName, members: [{ assetId: 'studio_export_asset' }],
      ...(kind === 'video' ? { directoryIds: ['reference'] } : {}),
    }),
  }))
  expect(screen.queryByRole('dialog', { name: '保存到媒体库' })).not.toBeInTheDocument()
})

function productionEditor(persistence = runtime.persistence) {
  const session = createDramaSession({ ...seedFeatureFilm(), dramaId: 'w1' })
  const origin = { episodeId: 'episode_001', sceneId: 'scene_001', rollId: 'roll_origin' }
  const roll: ProductionRoll = {
    id: origin.rollId as ProductionRoll['id'],
    sceneId: origin.sceneId as ProductionRoll['sceneId'],
    episodeId: origin.episodeId as ProductionRoll['episodeId'],
    order: 0,
    createdAt: 1,
    stageNodes: [{ id: 'scene_A', name: 'Scene A', createdAt: 1 }],
  }
  const otherRoll = { ...roll, id: 'roll_other' as ProductionRoll['id'], order: 1 }
  session.upsertProductionRoll(roll)
  session.upsertProductionRoll(otherRoll)
  const upload = vi.fn(async (_blob: Blob, kind: string) => ({ assetId: `${kind}_asset` }))
  render(
    <AppRuntimeContext.Provider value={{ ...runtime, session, persistence, assetStore: { ...runtime.assetStore, upload } }}>
      <StageEditorView sceneId="scene_A" productionOrigin={origin} />
    </AppRuntimeContext.Provider>,
  )
  return { session, roll, otherRoll, upload }
}

function exportStageMedia(kind: WorkbenchExport['kind'] = 'image') {
  let saved!: Promise<void>
  const common = { size: 5, width: 1, height: 1, renderMode: 'styled' as const }
  const output: WorkbenchExport = kind === 'image' ? {
    ...common, kind, fileName: 'frame.png', mimeType: 'image/png', timeMs: 0,
    blob: new Blob(['frame'], { type: 'image/png' }),
  } : {
    ...common, kind, fileName: 'take.webm', mimeType: 'video/webm', fps: 30,
    durationMs: 1000, codec: 'vp9', encoding: 'webcodecs', range: { startMs: 0, endMs: 1000 },
    blob: new Blob(['video'], { type: 'video/webm' }),
  }
  act(() => {
    const save = camera.boot!.onSaveExport
    expect(save).toBeTypeOf('function')
    saved = save!(output)
  })
  return { saved }
}

test.each([
  ['image', 'frame.png', 'image/png'],
  ['video', 'take.webm', 'video/webm'],
] as const)('将 $0 原文件添加到 Agent 对话草稿', async (kind, name, type) => {
  const { upload } = productionEditor()
  await screen.findByTestId('camera-scene')
  const files: File[] = []
  const collect = (event: Event) => files.push((event as CustomEvent<File>).detail)
  window.addEventListener(AGENT_OPEN_EVENT, collect)
  try {
    const { saved } = exportStageMedia(kind)
    fireEvent.click(await screen.findByRole('button', { name: '添加到 Agent 对话' }))
    await act(async () => { await saved })
    expect(files).toHaveLength(1)
    expect(files[0]).toMatchObject({ name, type, size: 5 })
    expect(upload).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener(AGENT_OPEN_EVENT, collect)
  }
})

test('从制片进入的摄影棚可把静帧和视频保存到来源胶片', async () => {
  const { session, roll, otherRoll, upload } = productionEditor()
  await screen.findByTestId('camera-scene')
  const { saved } = exportStageMedia()
  const dialog = await screen.findByRole('dialog', { name: '导出图片' })
  expect(within(dialog).queryByText('frame.png')).not.toBeInTheDocument()
  expect(upload).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: '导出到制片画布' }))
  await act(async () => { await saved })

  const video = exportStageMedia('video')
  const videoDialog = await screen.findByRole('dialog', { name: '导出视频' })
  expect(within(videoDialog).queryByText('take.webm')).not.toBeInTheDocument()
  expect(upload).toHaveBeenCalledTimes(1)
  fireEvent.click(within(videoDialog).getByRole('button', { name: '导出到制片画布' }))
  await act(async () => { await video.saved })
  expect(session.getProductionRoll(roll.id)?.imageNodes).toEqual([
    expect.objectContaining({ name: 'frame.png', imageAssetId: 'production_image_asset', sourceStageId: 'scene_A' }),
  ])
  expect(session.getProductionRoll(roll.id)?.videoNodes).toEqual([
    expect.objectContaining({ name: 'take.webm', assetId: 'production_video_asset', sourceStageId: 'scene_A' }),
  ])
  expect(session.getProductionRoll(otherRoll.id)?.imageNodes).toBeUndefined()
  expect(session.getProductionRoll(otherRoll.id)?.videoNodes).toBeUndefined()
  fireEvent.click(screen.getByRole('button', { name: '退出场景' }))
  expect(screen.queryByRole('button', { name: '返回制片画布' })).not.toBeInTheDocument()
  expect(location.hash).toBe('#/dramas/w1/production/episode_001/scene_001?roll=roll_origin')
})

test('静帧可单独保存到媒体库，收录重试复用已上传的图片', async () => {
  const { session, roll, upload } = productionEditor()
  await screen.findByTestId('camera-scene')

  const { saved } = exportStageMedia()
  const dialog = await screen.findByRole('dialog', { name: '导出图片' })
  fireEvent.click(within(dialog).getByRole('button', { name: '保存到媒体库' }))
  const libraryDialog = await screen.findByRole('dialog', { name: '保存到媒体库' })
  fireEvent.click(await within(libraryDialog).findByRole('button', { name: '镜头参考' }))
  fireEvent.click(within(libraryDialog).getByRole('button', { name: '预览素材' }))
  fetchScene.mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(Response.json({ id: 'media_entry' }, { status: 201 }))
  const confirm = within(libraryDialog).getByRole('button', { name: '确认收录' })
  fireEvent.click(confirm)
  await within(libraryDialog).findByRole('alert')
  fireEvent.click(confirm)
  await act(async () => { await saved })

  expect(upload).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), 'production_image')
  const requests = fetchScene.mock.calls.filter(([url]) => url === '/api/dramas/w1/media-library')
  expect(requests).toHaveLength(2)
  for (const [, request] of requests) {
    expect(request?.method).toBe('POST')
    expect(JSON.parse(String(request?.body))).toEqual({
      title: 'frame.png', members: [{ assetId: 'production_image_asset' }], directoryIds: ['reference', 'preview'],
    })
  }
  expect(session.getProductionRoll(roll.id)?.imageNodes).toBeUndefined()
})

test('从制片进入的摄影棚可把视频单独保存到媒体库', async () => {
  const { session, roll, upload } = productionEditor()
  await screen.findByTestId('camera-scene')

  const { saved } = exportStageMedia('video')
  const dialog = await screen.findByRole('dialog', { name: '导出视频' })
  fireEvent.click(within(dialog).getByRole('button', { name: '保存到媒体库' }))
  const libraryDialog = await screen.findByRole('dialog', { name: '保存到媒体库' })
  await within(libraryDialog).findByRole('button', { name: '镜头参考' })
  fetchScene.mockResolvedValueOnce(Response.json({ id: 'media_entry' }, { status: 201 }))
  fireEvent.click(within(libraryDialog).getByRole('button', { name: '确认收录' }))
  await act(async () => { await saved })

  expect(upload).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), 'production_video')
  expect(fetchScene).toHaveBeenLastCalledWith('/api/dramas/w1/media-library', expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({ title: 'take.webm', members: [{ assetId: 'production_video_asset' }] }),
  }))
  expect(session.getProductionRoll(roll.id)?.videoNodes).toBeUndefined()
})

test('媒体库收录失败后改存到画布时复用原图片', async () => {
  const { session, roll, upload } = productionEditor()
  await screen.findByTestId('camera-scene')

  const { saved } = exportStageMedia()
  const dialog = await screen.findByRole('dialog', { name: '导出图片' })
  fireEvent.click(within(dialog).getByRole('button', { name: '保存到媒体库' }))
  const libraryDialog = await screen.findByRole('dialog', { name: '保存到媒体库' })
  await within(libraryDialog).findByRole('button', { name: '镜头参考' })
  fetchScene.mockResolvedValueOnce(new Response(null, { status: 500 }))
  fireEvent.click(within(libraryDialog).getByRole('button', { name: '确认收录' }))
  await within(libraryDialog).findByRole('alert')
  fireEvent.click(within(libraryDialog).getByRole('button', { name: '关闭' }))
  const destinationDialog = await screen.findByRole('dialog', { name: '导出图片' })
  fireEvent.click(within(destinationDialog).getByRole('button', { name: '导出到制片画布' }))
  await act(async () => { await saved })

  expect(upload).toHaveBeenCalledTimes(1)
  expect(session.getProductionRoll(roll.id)?.imageNodes).toEqual([
    expect.objectContaining({ imageAssetId: 'production_image_asset', sourceStageId: 'scene_A' }),
  ])
})

test('画布同步失败后只重试同步已添加的节点', async () => {
  const flush = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined)
  const { session, roll, upload } = productionEditor({ ...runtime.persistence, flush })
  await screen.findByTestId('camera-scene')

  const { saved } = exportStageMedia()
  const dialog = await screen.findByRole('dialog', { name: '导出图片' })
  fireEvent.click(within(dialog).getByRole('button', { name: '导出到制片画布' }))
  await within(dialog).findByRole('alert')
  expect(within(dialog).getByRole('button', { name: '关闭' })).toBeEnabled()
  fireEvent.click(within(dialog).getByRole('button', { name: '重试' }))
  await act(async () => { await saved })

  expect(upload).toHaveBeenCalledTimes(1)
  expect(flush).toHaveBeenCalledTimes(2)
  expect(session.getProductionRoll(roll.id)?.imageNodes).toHaveLength(1)
})

test('取消选择导出位置时不保存图片', async () => {
  const { session, roll, upload } = productionEditor()
  await screen.findByTestId('camera-scene')
  const { saved } = exportStageMedia()
  const dialog = await screen.findByRole('dialog', { name: '导出图片' })
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }))
  await act(async () => { await saved })
  expect(upload).not.toHaveBeenCalled()
  expect(session.getProductionRoll(roll.id)?.imageNodes).toBeUndefined()
  expect(screen.queryByRole('dialog', { name: '导出图片' })).not.toBeInTheDocument()
})

test('导出位置对话框的 Tab 不触发摄影棚快捷键', async () => {
  productionEditor()
  await screen.findByTestId('camera-scene')
  const { saved } = exportStageMedia()
  const dialog = await screen.findByRole('dialog', { name: '导出图片' })
  const studioShortcut = (event: KeyboardEvent) => { if (event.key === 'Tab') event.preventDefault() }
  window.addEventListener('keydown', studioShortcut)
  try {
    const exportButton = within(dialog).getByRole('button', { name: '导出到制片画布' })
    expect(fireEvent.keyDown(exportButton, { key: 'Tab' })).toBe(true)
    fireEvent.keyDown(exportButton, { key: 'Escape' })
    await act(async () => { await saved })
  } finally {
    window.removeEventListener('keydown', studioShortcut)
  }
})

function expectPatch(sceneId: string, revision: number, value: string) {
  const [url, request] = fetchScene.mock.lastCall!
  expect(url).toBe(`/api/dramas/w1/scenes3d/${sceneId}`)
  expect(request?.method).toBe('PATCH')
  expect(new Headers(request?.headers).get('If-Match')).toBe(`"${revision}"`)
  expect(JSON.parse(String(request?.body))).toEqual([{ op: 'replace', path: '/scene', value }])
}

test('A→B→A route remounts reset the singleton after pending flush and restore each scene config/callback', async () => {
  const view = render(editor('scene_A'))
  expect(await screen.findByTestId('camera-scene')).toHaveTextContent('stage:scene_A')
  expect(camera.history).toHaveLength(1)

  const pendingFlush = deferred<void>()
  camera.flushState.mockReturnValueOnce(pendingFlush.promise)
  view.rerender(editor('scene_B'))
  await act(async () => {})
  expect(camera.flushState).toHaveBeenCalledTimes(1)
  expect(camera.reset).not.toHaveBeenCalled()
  expect(camera.history).toHaveLength(1)

  await act(async () => { pendingFlush.resolve() })
  await waitFor(() => expect(camera.history).toHaveLength(2))
  expect(camera.reset).toHaveBeenCalledTimes(1)
  expect(camera.flushState.mock.invocationCallOrder[0]).toBeLessThan(
    camera.reset.mock.invocationCallOrder[0]!,
  )
  expect(await screen.findByTestId('camera-scene')).toHaveTextContent('stage:scene_B')
  expect(camera.history[1]).toMatchObject({
    project: 'stage:scene_B',
    state: { initialState: { scene: 'B' } },
  })
  expect(camera.history[1]!.state.onStateChange).not.toBe(camera.history[0]!.state.onStateChange)

  view.rerender(editor('scene_A'))
  await waitFor(() => expect(camera.history).toHaveLength(3))
  expect(await screen.findByTestId('camera-scene')).toHaveTextContent('stage:scene_A')
  expect(camera.history[2]).toMatchObject({
    project: 'stage:scene_A',
    state: { initialState: { scene: 'A' } },
  })
  expect(camera.history[2]!.state.onStateChange).not.toBe(camera.history[1]!.state.onStateChange)
  expect(camera.history[2]!.state.onStateChange).not.toBe(camera.history[0]!.state.onStateChange)

  await act(async () => {
    await camera.history[2]!.state.onStateChange({ scene: 'A-current' })
  })
  expectPatch('scene_A', 1, 'A-current')
})

test('scene A exit flush rejection still resets A and lets scene B boot with its own callback', async () => {
  const failure = new Error('save failed during exit')
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  const view = render(editor('scene_A'))
  try {
    expect(await screen.findByTestId('camera-scene')).toHaveTextContent('stage:scene_A')
    camera.flushState.mockRejectedValueOnce(failure)
    camera.dispose.mockRejectedValueOnce(failure)
    view.rerender(editor('scene_B'))

    await waitFor(() => expect(camera.history).toHaveLength(2))
    expect(camera.reset).toHaveBeenCalledTimes(1)
    expect(await screen.findByTestId('camera-scene')).toHaveTextContent('stage:scene_B')
    expect(camera.history[1]).toMatchObject({
      project: 'stage:scene_B',
      state: { initialState: { scene: 'B' } },
    })
    expect(camera.history[1]!.state.onStateChange).not.toBe(camera.history[0]!.state.onStateChange)
    expect(errorSpy).toHaveBeenCalledWith('3D 场景切换前保存失败', failure)

    await act(async () => {
      await camera.history[1]!.state.onStateChange({ scene: 'B-current' })
    })
    expectPatch('scene_B', 4, 'B-current')
  } finally {
    view.unmount()
    errorSpy.mockRestore()
  }
})

async function requestPublish() {
  fireEvent.click(await screen.findByRole('button', { name: '场景 Scene A 操作', expanded: false }))
  fireEvent.click(await screen.findByRole('menuitem', { name: '发布到全局' }))
  const confirmation = await screen.findByRole('alertdialog', { name: '发布场景到全局' })
  fireEvent.click(within(confirmation).getByRole('button', { name: '发布' }))
  return confirmation
}

test('publish waits for a slow scene-exit save before snapshotting', async () => {
  const saving = deferred<Response>()
  const view = render(editor('scene_A'))
  expect(await screen.findByTestId('camera-scene')).toHaveTextContent('stage:scene_A')
  fetchScene.mockReturnValueOnce(saving.promise)
  await act(async () => {
    const write = camera.history[0]!.state.onStateChange({ scene: 'A-latest' })
    camera.flushState.mockReturnValueOnce(write)
  })
  const saveStatusWhilePending = screen.queryByTestId('stage-save-status')
  view.rerender(<DramaStageView dramaId="w1" />)
  await requestPublish()

  expect(publishStageScene).not.toHaveBeenCalled()
  await act(async () => {
    saving.resolve(savedResponse(2))
  })
  await waitFor(() => expect(publishStageScene).toHaveBeenCalledWith(
    { baseUrl: '', dramaId: 'w1' },
    'scene_A',
  ))
  expect(saveStatusWhilePending).toBeNull()
})

test('reloads a remote scene only if the editor is still idle after fetching it', async () => {
  render(editor('scene_A'))
  await screen.findByTestId('camera-scene')
  const pendingLoad = deferred<Response>()
  fetchScene.mockReturnValueOnce(pendingLoad.promise)
  act(() => sockets[0]!.notify(2))

  camera.hasTemporaryChanges.mockReturnValue(true)
  await act(async () => {
    pendingLoad.resolve(sceneResponse({ ...scenes.scene_A!, revision: 2, state: { scene: 'remote' } }))
  })
  expect(screen.getByText('服务器上有更新的场景版本')).toBeVisible()
  expect(camera.history).toHaveLength(1)

  camera.hasTemporaryChanges.mockReturnValue(false)
  fetchScene.mockResolvedValueOnce(sceneResponse({ ...scenes.scene_A!, revision: 3, state: { scene: 'latest' } }))
  act(() => sockets[0]!.notify(3))
  await waitFor(() => expect(camera.history[1]?.state.initialState).toEqual({ scene: 'latest' }))
})

test('ignores the in-flight commit echo and reuses its key after an ambiguous failure', async () => {
  render(editor('scene_A'))
  await screen.findByTestId('camera-scene')
  const pendingSave = deferred<Response>()
  fetchScene.mockReturnValueOnce(pendingSave.promise)
  const content = { scene: 'local' }
  const write = camera.history[0]!.state.onStateChange
  await act(async () => {
    const result = write(content)
    await Promise.resolve()
    const key = new Headers(fetchScene.mock.lastCall?.[1]?.headers).get('Idempotency-Key')!
    sockets[0]!.notify(2, key)
    expect(screen.queryByText('服务器上有更新的场景版本')).toBeNull()
    pendingSave.resolve(new Response(null, { status: 503 }))
    await expect(result).rejects.toThrow('503')
  })
  expect(screen.getByTestId('stage-save-status')).toHaveAttribute('data-save-status', 'error')
  const original = fetchScene.mock.lastCall?.[1]
  await act(async () => { await write(content) })
  const retry = fetchScene.mock.lastCall?.[1]
  expect(retry?.body).toBe(original?.body)
  expect(new Headers(retry?.headers).get('Idempotency-Key'))
    .toBe(new Headers(original?.headers).get('Idempotency-Key'))
  expect(screen.queryByTestId('stage-save-status')).not.toBeInTheDocument()
})

test('failed scene-exit flush blocks publish but does not block the next scene boot', async () => {
  const failure = new Error('exit save unavailable')
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  const view = render(editor('scene_A'))
  try {
    expect(await screen.findByTestId('camera-scene')).toHaveTextContent('stage:scene_A')
    camera.flushState.mockRejectedValueOnce(failure)
    view.rerender(<DramaStageView dramaId="w1" />)
    await requestPublish()

    expect(await screen.findByRole('alert')).toHaveTextContent('exit save unavailable')
    expect(publishStageScene).not.toHaveBeenCalled()

    view.rerender(editor('scene_B'))
    expect(await screen.findByTestId('camera-scene')).toHaveTextContent('stage:scene_B')
  } finally {
    view.unmount()
    errorSpy.mockRestore()
  }
})

function sharedScene(revision: number, x: number, canEdit = true) {
  const position = { x, y: 1, z: 2 }
  const modelingDocument = JSON.stringify({
    schema: 1, semantics: 'solid-v1', unit: 'm', up: 'Y', pivot: [0, 0, 0],
    base: { id: 'box', kind: 'box', size: ['width', 'height', 'depth'].map(bind => ({ bind })), anchor: 'bottomCenter' },
    modifiers: [], slots: [{ id: 'body', label: 'Body' }],
  })
  const byObject = {
    Placements: { list: JSON.stringify([{ key: 'Box', position, procedural: { schema: 1, uid: 'box' } }]) },
    Box: { modelingDocument },
  }
  const state = { definitionVersion: '0.4.0', revisionHistory: [], sheetsById: { Scene: { staticOverrides: { byObject } } } }
  const scene = { ...scenes.scene_A!, revision, state }
  return Response.json({ scene, collaboration: true, canEdit }, { headers: { etag: `"${revision}"` } })
}

test('viewers follow shared updates without controls to move objects or switch modes', async () => {
  fetchScene.mockResolvedValueOnce(sharedScene(2, 0, false))
  render(editor('scene_A'))
  const x = await screen.findByTestId('stage-share-x')
  expect(x).toBeDisabled()
  expect(screen.getByTestId('stage-share-move')).toBeDisabled()
  expect(screen.getByTestId('stage-share-toggle')).toBeDisabled()
  fetchScene.mockResolvedValueOnce(sharedScene(3, 4, false))
  act(() => sockets[0]!.notify(3))
  await waitFor(() => expect(x).toHaveValue(4))
  expect(x).toBeDisabled()
  expect(camera.applySceneState).toHaveBeenCalledTimes(1)
})

test('shared scenes lock Workbench, keep stale inputs until discard and apply remote state in place', async () => {
  fetchScene.mockResolvedValueOnce(sharedScene(2, 0))
  render(editor('scene_A'))
  const x = await screen.findByTestId('stage-share-x')
  const status = screen.getByTestId('stage-share-status')
  expect(camera.setReadOnly).toHaveBeenCalledWith(true)
  expect(camera.boot!.state.onStateChange).toBeUndefined()
  expect(screen.getByTestId('stage-share-uid')).toHaveTextContent('Box')
  fireEvent.change(x, { target: { value: '9' } })
  expect(screen.getByTestId('stage-share-toggle')).toBeDisabled()
  fetchScene.mockResolvedValueOnce(sharedScene(3, 4))
  act(() => sockets[0]!.notify(3))
  await waitFor(() => expect(status).toHaveAttribute('data-phase', 'pending'))
  expect(x).toHaveValue(9)
  expect(camera.applySceneState).not.toHaveBeenCalled()

  fetchScene.mockResolvedValueOnce(new Response(null, { status: 412 }))
  fireEvent.click(screen.getByTestId('stage-share-move'))
  await waitFor(() => expect(status).toHaveAttribute('data-phase', 'conflict'))
  const [url, move] = fetchScene.mock.lastCall!
  expect(url).toBe('/api/dramas/w1/scenes3d/scene_A/moves')
  expect(new Headers(move?.headers).get('If-Match')).toBe('"2"')
  expect(JSON.parse(String(move?.body))).toMatchObject({ uid: 'box', position: [9, 1, 2] })
  expect(x).toHaveValue(9)
  expect(x).toBeDisabled()

  fetchScene.mockResolvedValueOnce(sharedScene(3, 4))
  fireEvent.click(screen.getByTestId('stage-share-discard'))
  await waitFor(() => expect(x).toHaveValue(4))
  expect(status).toHaveAttribute('data-revision', '3')
  expect(camera.applySceneState).toHaveBeenCalledTimes(1)
  expect(camera.history).toHaveLength(1)
  expect(screen.getByTestId('stage-share-toggle')).toBeEnabled()
})

test('enabling and disabling collaboration use the current revision and restore normal saves', async () => {
  render(editor('scene_A'))
  const toggle = await screen.findByTestId('stage-share-toggle')
  camera.hasTemporaryChanges.mockReturnValue(true)
  fireEvent.click(toggle)
  expect(camera.setReadOnly).not.toHaveBeenCalled()
  camera.hasTemporaryChanges.mockReturnValue(false)
  fetchScene.mockResolvedValueOnce(Response.json({ revision: 2 })).mockResolvedValueOnce(sharedScene(2, 0))
  fireEvent.click(toggle)
  await screen.findByTestId('stage-share-status')
  fetchScene.mockResolvedValueOnce(Response.json({ revision: 3 }))
    .mockResolvedValueOnce(sceneResponse({ ...scenes.scene_A!, revision: 3 }))
  fireEvent.click(screen.getByTestId('stage-share-toggle'))
  await waitFor(() => expect(camera.history).toHaveLength(3))
  expect(camera.boot!.state.onStateChange).toBeTypeOf('function')
  expect(fetchScene.mock.calls.filter(([url]) => String(url).endsWith('/collaboration'))
    .map(([, request]) => [new Headers(request?.headers).get('If-Match'), request?.body]))
    .toEqual([['"1"', '{"enabled":true}'], ['"2"', '{"enabled":false}']])
})
