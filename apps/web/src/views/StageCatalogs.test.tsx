import '@testing-library/jest-dom/vitest'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryEntityStore, type SetId, type StageSceneDocument, type StageSceneSummary } from '@dreamloom/script-core'
import { DramaStageView } from './DramaStageView.js'
import { StageGlobalView } from './StageGlobalView.js'
import {
  createStageScene,
  deleteStageScene,
  getStageScene,
  importStageLibraryEntry,
  importStageScene,
  listStageScenes,
  publishStageLibraryEntry,
  publishStageScene,
  updateStageScene,
} from '../stage/api.js'
import { createHttpLibrarySource } from '../stage/httpLibrarySource.js'

vi.mock('../stage/api.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../stage/api.js')>(),
  createStageScene: vi.fn(),
  deleteStageScene: vi.fn(),
  getStageScene: vi.fn(),
  importStageLibraryEntry: vi.fn(),
  importStageScene: vi.fn(),
  listStageScenes: vi.fn(),
  publishStageLibraryEntry: vi.fn(),
  publishStageScene: vi.fn(),
  updateStageScene: vi.fn(),
}))

vi.mock('../stage/httpLibrarySource.js', () => ({
  createHttpLibrarySource: vi.fn(),
}))

const scene: StageSceneSummary = {
  id: 'scene_1',
  dramaId: 'w1',
  name: '码头夜景',
  scope: 'drama',
  revision: 3,
  createdAt: 1,
  updatedAt: 2,
}

const document: StageSceneDocument = {
  ...scene,
  state: { sheets: { scene: { staticOverrides: [] } } },
  stateVersion: 1,
  libraryEntryIds: ['model_1'],
}

const globalScene: StageSceneSummary = {
  ...scene,
  id: 'global_scene_1',
  dramaId: 'global',
  name: '公共码头',
  scope: 'global',
}

const dramas = [
  { id: 'w1', name: '剧本一', createdAt: 1 },
  { id: 'w2', name: '剧本二', createdAt: 2 },
]

function sceneDocument(value: StageSceneSummary): StageSceneDocument {
  return {
    ...value,
    state: null,
    stateVersion: 1,
    libraryEntryIds: [],
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  location.hash = '#/dramas/w1/stage'
  vi.mocked(listStageScenes).mockResolvedValue([scene])
  vi.mocked(getStageScene).mockResolvedValue(document)
  vi.mocked(createHttpLibrarySource).mockImplementation(({ dramaId }) => ({
    listEntries: vi.fn().mockResolvedValue([
      dramaId === 'global'
        ? { id: 'global_model', kind: 'model', name: '公共椅子', rig: 'static' }
        : { id: 'local_model', kind: 'model', name: '私有桌子', rig: 'static' },
    ]),
  }) as never)
})

test.each([
  { name: '全局场景列表', view: <StageGlobalView dramas={dramas} />, entry: globalScene },
  { name: '摄影棚场景列表', view: <DramaStageView dramaId="w1" />, entry: scene },
])('$name replaces the loading grid with its scene cards', async ({ name, view, entry }) => {
  const request = deferred<StageSceneSummary[]>()
  vi.mocked(listStageScenes).mockReturnValueOnce(request.promise)
  await act(async () => { render(view) })

  const loading = screen.getByRole('list', { name, busy: true })
  expect(within(loading).queryByRole('listitem')).not.toBeInTheDocument()
  await act(async () => request.resolve([entry]))
  expect(within(screen.getByRole('list', { name, busy: false })).getByText(entry.name)).toBeInTheDocument()
})

describe('DramaStageView', () => {
  test('shows set names on the corresponding scene cards as bindings change', async () => {
    const otherScene = { ...scene, id: 'scene_2', name: '候船厅' }
    vi.mocked(listStageScenes).mockResolvedValue([{ ...scene, coverVersion: 'render1' }, otherScene])
    const entityStore = createMemoryEntityStore()
    const ferrySet = 'set_ferry' as SetId
    const entranceSet = 'set_entrance' as SetId
    const assetStore = { url: (id: string) => '/assets/' + id, upload: vi.fn() }
    entityStore.upsertSet({ id: ferrySet, name: '客运码头', createdAt: 1, stageSceneId: scene.id, imageAssetId: 'dock' })
    entityStore.upsertSet({ id: entranceSet, name: '售票区', createdAt: 2, stageSceneId: scene.id })
    render(<DramaStageView dramaId="w1" entityStore={entityStore} assetStore={assetStore} />)

    const dock = await screen.findByRole('button', { name: '打开场景 码头夜景' })
    const waitingRoom = screen.getByRole('button', { name: '打开场景 候船厅' })
    expect(dock).toHaveAccessibleDescription('布景 · 客运码头和售票区')
    const renderedCover = within(dock).getByAltText('')
    expect(renderedCover).toHaveAttribute('src', '/api/dramas/w1/scenes3d/scene_1/cover?v=render1')
    fireEvent.error(renderedCover)
    expect(within(dock).getByAltText('客运码头 · 堪景图')).toHaveAttribute('src', '/assets/dock')
    expect(waitingRoom).not.toHaveAccessibleDescription()

    act(() => {
      entityStore.bindSetStage(ferrySet, otherScene.id)
      entityStore.bindSetStage(entranceSet, null)
    })
    expect(dock).not.toHaveAccessibleDescription()
    expect(within(dock).queryByAltText('客运码头 · 堪景图')).not.toBeInTheDocument()
    expect(waitingRoom).toHaveAccessibleDescription('布景 · 客运码头')
    fireEvent.error(within(waitingRoom).getByAltText('客运码头 · 堪景图'))
    expect(within(waitingRoom).getByAltText('')).toHaveAttribute('src', '/production/studio-scene.svg')
  })

  test('creates a scene through the dialog and shows the returned catalog item', async () => {
    vi.mocked(listStageScenes).mockResolvedValueOnce([]).mockResolvedValueOnce([scene])
    vi.mocked(createStageScene).mockResolvedValue(document)
    render(<DramaStageView dramaId="w1" />)

    fireEvent.click(await screen.findByRole('button', { name: '新建场景' }))
    const dialog = await screen.findByRole('dialog', { name: '新建摄影棚场景' })
    fireEvent.change(within(dialog).getByLabelText('场景名称'), { target: { value: '  码头夜景  ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '创建' }))

    await waitFor(() => expect(createStageScene).toHaveBeenCalledWith(
      expect.objectContaining({ dramaId: 'w1' }),
      '码头夜景',
    ))
    expect(await screen.findByRole('button', { name: '打开场景 码头夜景' })).toBeInTheDocument()
  })

  test('opens a scene at the exact editor URL', async () => {
    render(<DramaStageView dramaId="w1" />)
    fireEvent.click(await screen.findByRole('button', { name: '打开场景 码头夜景' }))
    expect(location.hash).toBe('#/stage/scene_1')
  })

  test('renames with the current state and expected revision', async () => {
    vi.mocked(updateStageScene).mockResolvedValue({ ...document, name: '雨夜码头', revision: 4 })
    render(<DramaStageView dramaId="w1" />)

    fireEvent.click(await screen.findByRole('button', { name: '场景 码头夜景 操作', expanded: false }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }))
    const dialog = await screen.findByRole('dialog', { name: '重命名场景' })
    const input = within(dialog).getByLabelText('场景名称')
    expect(input).toHaveValue('码头夜景')
    fireEvent.change(input, { target: { value: '雨夜码头' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))

    await waitFor(() => expect(updateStageScene).toHaveBeenCalledWith(
      expect.objectContaining({ dramaId: 'w1' }),
      'scene_1',
      { name: '雨夜码头', state: document.state, expectedRevision: 3 },
    ))
    expect(await screen.findByRole('button', { name: '打开场景 雨夜码头' })).toBeInTheDocument()
  })

  test('duplicates a scene from its menu and opens the new scene independently', async () => {
    const copy = { ...document, id: 'scene_copy', sourceSceneId: scene.id, name: '雨夜码头', revision: 1 }
    const fetchFn: typeof fetch = async (input, init) => {
      if (!String(input).endsWith('/api/dramas/w1/scenes3d/scene_1/duplicate') || init?.method !== 'POST') {
        return new Response(null, { status: 404 })
      }
      if (JSON.parse(String(init.body)).name !== copy.name) return new Response(null, { status: 400 })
      return Response.json({ scene: copy }, { status: 201 })
    }
    render(<DramaStageView dramaId="w1" fetchFn={fetchFn} />)

    fireEvent.click(await screen.findByRole('button', { name: '场景 码头夜景 操作', expanded: false }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '复制场景' }))
    const dialog = await screen.findByRole('dialog', { name: '复制场景' })
    const input = within(dialog).getByLabelText('场景名称')
    expect(input).toHaveValue('码头夜景（副本）')
    fireEvent.change(input, { target: { value: '  雨夜码头  ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: '复制场景' }))

    const copyButton = await screen.findByRole('button', { name: '打开场景 雨夜码头' })
    expect(screen.getByRole('button', { name: '打开场景 码头夜景' })).toBeInTheDocument()
    fireEvent.click(copyButton)
    expect(location.hash).toBe('#/stage/scene_copy')
  })

  test('deletes only after AlertDialog confirmation', async () => {
    vi.mocked(deleteStageScene).mockResolvedValue(undefined)
    render(<DramaStageView dramaId="w1" />)

    fireEvent.click(await screen.findByRole('button', { name: '场景 码头夜景 操作', expanded: false }))
    const menu = within(await screen.findByRole('menu'))
    const deleteItem = menu.getByRole('menuitem', { name: '删除' })
    expect(menu.getAllByRole('menuitem').at(-1)).toBe(deleteItem)
    expect(menu.queryAllByRole('separator')).toHaveLength(0)
    expect(deleteItem).toHaveClass('hover:text-destructive', 'focus-visible:text-destructive')
    fireEvent.click(deleteItem)
    const confirmation = await screen.findByRole('alertdialog', { name: '删除场景' })
    expect(deleteStageScene).not.toHaveBeenCalled()
    fireEvent.click(within(confirmation).getByRole('button', { name: '删除' }))

    await waitFor(() => expect(deleteStageScene).toHaveBeenCalledWith(
      expect.objectContaining({ dramaId: 'w1' }),
      'scene_1',
    ))
    expect(await screen.findByText('还没有摄影棚场景')).toBeInTheDocument()
  })

  test('publishes a drama scene as an immutable global snapshot', async () => {
    vi.mocked(publishStageScene).mockResolvedValue(sceneDocument(globalScene))
    render(<DramaStageView dramaId="w1" />)

    fireEvent.click(await screen.findByRole('button', { name: '场景 码头夜景 操作', expanded: false }))
    fireEvent.click(await screen.findByRole('menuitem', { name: '发布到全局' }))
    const confirmation = await screen.findByRole('alertdialog', { name: '发布场景到全局' })
    fireEvent.click(within(confirmation).getByRole('button', { name: '发布' }))

    await waitFor(() => expect(publishStageScene).toHaveBeenCalledWith(
      expect.objectContaining({ dramaId: 'w1' }),
      'scene_1',
    ))
  })
})

describe('StageGlobalView', () => {
  test.each([['姿势', 'pose'], ['动作', 'animation']] as const)('filters %s by origin and pack, then publishes only the selected project asset', async (tab, kind) => {
    const pack = { name: 'Studio Vol. 1', category: { name: '坐姿' } }
    const plugin = { id: 'pack-item', kind, name: '素材 A', pack }
    const file = { id: 'file-item', kind, name: '素材 B', studioOrigin: 'file' }
    const created = { id: 'project-item', kind, name: '素材 C' }
    vi.mocked(createHttpLibrarySource).mockImplementation(({ dramaId }) => ({
      listEntries: async (type: string) => type !== kind ? [] : dramaId === 'global' ? [plugin] : [created, file],
    }) as never)
    render(<StageGlobalView dramas={dramas} />)
    fireEvent.click(screen.getByRole('tab', { name: tab }))
    expect(await screen.findByText('素材 A')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '本地导入' }))
    expect(screen.getByText('素材 B')).toBeInTheDocument()
    expect(screen.queryByText('素材 A')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '插件素材' }))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'vol. 1' } })
    expect(screen.getByText('素材 A')).toBeInTheDocument()
    expect(screen.queryByText('素材 B')).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '自建素材' }))
    fireEvent.click(screen.getByRole('button', { name: '发布素材 素材 C' }))
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '发布' }))
    await waitFor(() => expect(publishStageLibraryEntry).toHaveBeenCalledWith(
      expect.objectContaining({ dramaId: 'w1' }), 'project-item',
    ))
  })

  test('imports a global scene into the selected drama', async () => {
    vi.mocked(listStageScenes).mockResolvedValue([globalScene])
    vi.mocked(importStageScene).mockResolvedValue(sceneDocument(scene))
    render(<StageGlobalView dramas={dramas} />)

    const importButton = await screen.findByRole('button', { name: '导入场景 公共码头' })
    expect(screen.getByRole('list', { name: '全局场景列表' })).toContainElement(importButton)
    fireEvent.click(importButton)
    const dialog = await screen.findByRole('dialog', { name: '导入场景到项目' })
    fireEvent.click(within(dialog).getByRole('combobox', { name: '目标项目' }))
    const option = await screen.findByRole('option', { name: '剧本二' })
    fireEvent.pointerDown(option)
    fireEvent.click(option)
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: '目标项目' })).toHaveTextContent('剧本二'))
    fireEvent.click(within(dialog).getByRole('button', { name: '导入' }))

    await waitFor(() => expect(importStageScene).toHaveBeenCalledWith(
      expect.objectContaining({ dramaId: 'w2' }),
      'global_scene_1',
    ))
  })

  test('model tabs import global entries and publish drama entries', async () => {
    vi.mocked(listStageScenes).mockResolvedValue([globalScene])
    vi.mocked(importStageLibraryEntry).mockResolvedValue({ id: 'imported_model', kind: 'model', name: '公共椅子' })
    vi.mocked(publishStageLibraryEntry).mockResolvedValue({ id: 'published_model', kind: 'model', name: '私有桌子' })
    render(<StageGlobalView dramas={dramas} />)

    fireEvent.click(await screen.findByRole('tab', { name: '模型' }))
    fireEvent.click(await screen.findByRole('button', { name: '导入模型 公共椅子' }))
    for (const name of ['全局模型列表', '项目模型列表']) {
      const grid = await screen.findByRole('list', { name })
      expect(grid).toHaveClass('catalog-card-grid')
      expect(within(grid).getAllByRole('listitem')).toHaveLength(1)
    }
    await waitFor(() => expect(importStageLibraryEntry).toHaveBeenCalledWith(
      expect.objectContaining({ dramaId: 'w1' }),
      'global_model',
    ))

    fireEvent.click(await screen.findByRole('button', { name: '发布模型 私有桌子' }))
    const confirmation = await screen.findByRole('alertdialog', { name: '发布模型到全局' })
    fireEvent.click(within(confirmation).getByRole('button', { name: '发布' }))
    await waitFor(() => expect(publishStageLibraryEntry).toHaveBeenCalledWith(
      expect.objectContaining({ dramaId: 'w1' }),
      'local_model',
    ))
  })

  test('keeps empty model states in a single catalog slot', async () => {
    vi.mocked(createHttpLibrarySource).mockReturnValue({
      listEntries: vi.fn().mockResolvedValue([]),
    } as never)
    render(<StageGlobalView dramas={dramas} />)

    fireEvent.click(await screen.findByRole('tab', { name: '模型' }))
    for (const title of ['还没有全局模型', '当前项目还没有模型']) {
      const empty = await screen.findByText(title)
      expect(empty.closest('.catalog-card-grid')?.childElementCount).toBe(1)
    }
  })

  test('loads the global model catalog without showing project loading when no project exists', async () => {
    const request = deferred<Array<{ id: string; kind: string; name: string }>>()
    vi.mocked(createHttpLibrarySource).mockReturnValue({
      listEntries: () => request.promise,
    } as never)
    render(<StageGlobalView dramas={[]} />)

    fireEvent.click(screen.getByRole('tab', { name: '模型' }))
    expect(screen.getByRole('list', { name: '全局模型列表', busy: true })).toBeInTheDocument()

    await act(async () => request.resolve([{ id: 'global_model', kind: 'model', name: '公共椅子' }]))
    expect(screen.getByRole('button', { name: '导入模型 公共椅子' })).toBeDisabled()
    expect(screen.queryByText('正在加载项目模型…')).not.toBeInTheDocument()
  })

  test('filters global entries out of mixed aggregated drama responses', async () => {
    const globalEntry = { id: 'global_model', kind: 'model', name: '公共椅子', rig: 'static' }
    const localEntry = { id: 'local_model', kind: 'model', name: '私有桌子', rig: 'static' }
    vi.mocked(createHttpLibrarySource).mockImplementation(({ dramaId }) => ({
      listEntries: vi.fn().mockResolvedValue(
        dramaId === 'global' ? [globalEntry] : [localEntry, globalEntry],
      ),
    }) as never)
    render(<StageGlobalView dramas={dramas} />)

    fireEvent.click(await screen.findByRole('tab', { name: '模型' }))
    expect(await screen.findByRole('button', { name: '发布模型 私有桌子' })).toBeInTheDocument()
    const dramaList = screen.getByRole('list', { name: '项目模型列表' })
    expect(within(dramaList).queryByText('公共椅子')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '发布模型 公共椅子' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导入模型 公共椅子' })).toBeInTheDocument()
  })

  test('clears actionable entries immediately when switching model dramas', async () => {
    const next = deferred<Array<{ id: string; kind: string; name: string }>>()
    vi.mocked(createHttpLibrarySource).mockImplementation(({ dramaId }) => ({
      listEntries: vi.fn().mockImplementation(() => {
        if (dramaId === 'global') {
          return Promise.resolve([{ id: 'global_model', kind: 'model', name: '公共椅子' }])
        }
        if (dramaId === 'w2') return next.promise
        return Promise.resolve([{ id: 'old_model', kind: 'model', name: '旧工作区模型' }])
      }),
    }) as never)
    render(<StageGlobalView dramas={dramas} />)

    fireEvent.click(await screen.findByRole('tab', { name: '模型' }))
    expect(await screen.findByRole('button', { name: '发布模型 旧工作区模型' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('combobox', { name: '模型所属项目' }))
    const option = await screen.findByRole('option', { name: '剧本二' })
    fireEvent.pointerDown(option)
    fireEvent.click(option)

    expect(screen.queryByRole('button', { name: '发布模型 旧工作区模型' })).not.toBeInTheDocument()
    expect(screen.getByRole('list', { name: '项目模型列表', busy: true })).toBeInTheDocument()
    await act(async () => next.resolve([{ id: 'new_model', kind: 'model', name: '新工作区模型' }]))
    expect(await screen.findByRole('button', { name: '发布模型 新工作区模型' })).toBeInTheDocument()
  })

  test('keeps the new drama visible when an import from the previous drama completes', async () => {
    const importCompletion = deferred<{ id: string; kind: 'model'; name: string }>()
    vi.mocked(importStageLibraryEntry).mockReturnValue(importCompletion.promise)
    vi.mocked(createHttpLibrarySource).mockImplementation(({ dramaId }) => ({
      listEntries: vi.fn().mockResolvedValue([
        dramaId === 'global'
          ? { id: 'global_model', kind: 'model', name: '公共椅子' }
          : dramaId === 'w1'
            ? { id: 'w1_model', kind: 'model', name: '工作区一模型' }
            : { id: 'w2_model', kind: 'model', name: '工作区二模型' },
      ]),
    }) as never)
    render(<StageGlobalView dramas={dramas} />)

    fireEvent.click(await screen.findByRole('tab', { name: '模型' }))
    expect(await screen.findByRole('button', { name: '发布模型 工作区一模型' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '导入模型 公共椅子' }))
    await waitFor(() => expect(importStageLibraryEntry).toHaveBeenCalledWith(
      expect.objectContaining({ dramaId: 'w1' }),
      'global_model',
    ))

    fireEvent.click(screen.getByRole('combobox', { name: '模型所属项目' }))
    const option = await screen.findByRole('option', { name: '剧本二' })
    fireEvent.pointerDown(option)
    fireEvent.click(option)
    expect(await screen.findByRole('button', { name: '发布模型 工作区二模型' })).toBeInTheDocument()

    await act(async () => importCompletion.resolve({ id: 'imported_model', kind: 'model', name: '导入模型' }))
    expect(screen.getByRole('button', { name: '发布模型 工作区二模型' })).toBeInTheDocument()
    expect(screen.queryByText('正在加载工作区模型…')).not.toBeInTheDocument()
  })

  test('ignores out-of-order responses and publishes against the entry source drama', async () => {
    const first = deferred<Array<{ id: string; kind: string; name: string }>>()
    const second = deferred<Array<{ id: string; kind: string; name: string }>>()
    vi.mocked(createHttpLibrarySource).mockImplementation(({ dramaId }) => ({
      listEntries: vi.fn().mockImplementation(() => {
        if (dramaId === 'global') {
          return Promise.resolve([{ id: 'global_model', kind: 'model', name: '公共椅子' }])
        }
        return dramaId === 'w1' ? first.promise : second.promise
      }),
    }) as never)
    vi.mocked(publishStageLibraryEntry).mockResolvedValue({ id: 'published_model', kind: 'model', name: '新工作区模型' })
    render(<StageGlobalView dramas={dramas} />)

    fireEvent.click(await screen.findByRole('tab', { name: '模型' }))
    fireEvent.click(await screen.findByRole('combobox', { name: '模型所属项目' }))
    const option = await screen.findByRole('option', { name: '剧本二' })
    fireEvent.pointerDown(option)
    fireEvent.click(option)
    await act(async () => second.resolve([{ id: 'new_model', kind: 'model', name: '新工作区模型' }]))
    expect(await screen.findByRole('button', { name: '发布模型 新工作区模型' })).toBeInTheDocument()

    await act(async () => first.resolve([{ id: 'old_model', kind: 'model', name: '旧工作区模型' }]))
    expect(screen.queryByRole('button', { name: '发布模型 旧工作区模型' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '发布模型 新工作区模型' }))
    const confirmation = await screen.findByRole('alertdialog', { name: '发布模型到全局' })
    fireEvent.click(within(confirmation).getByRole('button', { name: '发布' }))
    await waitFor(() => expect(publishStageLibraryEntry).toHaveBeenCalledWith(
      expect.objectContaining({ dramaId: 'w2' }),
      'new_model',
    ))
  })
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}
