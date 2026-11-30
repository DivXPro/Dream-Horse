import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import type {
  CameraStudioApi,
  LibraryEntry,
  MaterialSlot,
  ModelEntry,
  SceneObjectSummary,
  WritableLibrarySource,
} from '@dreamerbird/camera-studio'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { StageSceneDocument } from '@dreamloom/script-core'
import { importStageLibraryEntry, publishStageLibraryEntry } from '../api.js'
import { loadStageSceneSession } from '../sceneSync.js'
import { useCameraStudioSnapshot } from '../useCameraStudioSnapshot.js'
import { StageEditorView } from '../../views/StageEditorView.js'
import { MaterialPanel } from './MaterialPanel.js'
import { ModelLibraryDialog } from './ModelLibraryDialog.js'
import { PrimitiveToolbar } from './PrimitiveToolbar.js'
import { SceneTreePanel } from './SceneTreePanel.js'

const { toastError, studioMock } = vi.hoisted(() => ({
  toastError: vi.fn(),
  studioMock: {
    api: undefined as unknown,
    useCameraStudio: vi.fn(() => ({
      ready: true,
      error: undefined,
      sceneProps: {},
      api: undefined as unknown,
      flushState: vi.fn().mockResolvedValue(undefined),
    })),
  },
}))
vi.mock('sonner', () => ({ toast: { error: toastError } }))
vi.mock('@dreamerbird/camera-studio', () => ({
  CameraScene: () => 'camera-scene',
  disposeCameraStudio: vi.fn().mockResolvedValue(undefined),
  registerModelPicker: vi.fn(),
  resetCameraStudio: vi.fn(),
  setCameraStudioLocale: vi.fn(),
  unregisterModelPicker: vi.fn(),
  useCameraStudio: studioMock.useCameraStudio,
}))
vi.mock('../../runtime.js', () => ({ useAppRuntime: () => ({ dramaId: 'w1' }) }))
vi.mock('../api.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../api.js')>(),
  importStageLibraryEntry: vi.fn(),
  publishStageLibraryEntry: vi.fn(),
}))
vi.mock('../sceneSync.js', () => ({
  loadStageSceneSession: vi.fn(),
  watchStageScene: () => () => {},
}))

const dramaModel: ModelEntry = {
  id: 'model_drama',
  kind: 'model',
  name: '工作区立方体',
  rig: 'static',
  blobId: 'blob_drama',
  contentHash: 'hash_drama',
  boneCount: 0,
  vertexCount: 8,
  createdAt: 1,
}
const globalModel: ModelEntry = {
  ...dramaModel,
  id: 'model_global',
  name: '公共椅子',
  blobId: 'blob_global',
  contentHash: 'hash_global',
}
const sceneObject: SceneObjectSummary = {
  id: 'model:cube',
  kind: 'model',
  key: 'cube',
  props: {},
  mounted: true,
}
const slot: MaterialSlot = {
  slotId: '0/0',
  slotKey: 'Body-abcd',
  meshName: 'Body',
  materialName: 'Paint',
  values: {
    color: '#ffffff',
    metalness: 0.1,
    roughness: 0.35,
    emissive: '#000000',
    opacity: 1,
    mapBlobId: '',
    normalMapBlobId: '',
    roughnessMapBlobId: '',
    metalnessMapBlobId: '',
    emissiveMapBlobId: '',
  },
}

function createApi() {
  return {
    ready: Promise.resolve(),
    subscribe: vi.fn(() => vi.fn()),
    selection: {
      get: vi.fn().mockResolvedValue({ objectIds: ['model:cube'] }),
      selectObject: vi.fn().mockResolvedValue(undefined),
    },
    assets: {
      list: vi.fn().mockResolvedValue([dramaModel, globalModel]),
      importModels: vi.fn().mockResolvedValue({ jobId: 'job_import' }),
      rename: vi.fn().mockResolvedValue(dramaModel),
      delete: vi.fn().mockResolvedValue({ deleted: true }),
    },
    jobs: {
      get: vi.fn().mockResolvedValue({
        jobId: 'job_import',
        kind: 'assets.importModels',
        state: 'succeeded',
        progress: 1,
        phase: 'loaded',
        result: [dramaModel],
        cancelable: false,
      }),
    },
    models: {
      create: vi.fn().mockResolvedValue({ objectId: 'model:cube', revision: 2 }),
      retry: vi.fn().mockResolvedValue({ revision: 3 }),
      replace: vi.fn().mockResolvedValue({ revision: 3 }),
    },
    objects: {
      list: vi.fn().mockResolvedValue([sceneObject]),
      delete: vi.fn().mockResolvedValue({ deleted: 'model:broken', revision: 3 }),
    },
    primitives: { create: vi.fn().mockResolvedValue({ objectId: 'model:box', revision: 2 }) },
    materials: {
      list: vi.fn().mockResolvedValue([slot]),
      update: vi.fn().mockResolvedValue({ revision: 2 }),
    },
    keyframes: { set: vi.fn().mockResolvedValue({ revision: 2 }) },
    sequence: {
      getState: vi.fn().mockResolvedValue({ playing: false, position: 1, length: 10 }),
    },
  } as unknown as CameraStudioApi
}

function createStorage(entries: LibraryEntry[] = [globalModel]) {
  return {
    listEntries: vi.fn().mockResolvedValue(entries),
    putBlob: vi.fn().mockResolvedValue('blob_texture'),
    deleteBlob: vi.fn().mockResolvedValue(undefined),
  } as unknown as WritableLibrarySource
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

function renderLibrary(api: CameraStudioApi, storage = createStorage()) {
  const onRefresh = vi.fn().mockResolvedValue(undefined)
  render(
    <ModelLibraryDialog
      open
      onOpenChange={vi.fn()}
      api={api}
      assets={[dramaModel, globalModel]}
      storage={storage}
      globalStorage={storage}
      baseUrl=""
      dramaId="w1"
      onRefresh={onRefresh}
    />,
  )
  return { onRefresh, storage }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(importStageLibraryEntry).mockResolvedValue(globalModel)
  vi.mocked(publishStageLibraryEntry).mockResolvedValue(globalModel)
})

describe('useCameraStudioSnapshot', () => {
  test('waits for ready, caches snapshots, and refreshes objects and selection on notifications', async () => {
    const ready = deferred<void>()
    const api = createApi()
    Object.defineProperty(api, 'ready', { value: ready.promise })
    const { result, rerender } = renderHook(() => useCameraStudioSnapshot(api))
    const initial = result.current

    expect(api.subscribe).not.toHaveBeenCalled()
    rerender()
    expect(result.current).toBe(initial)

    await act(async () => { ready.resolve() })
    await waitFor(() => expect(result.current.ready).toBe(true))
    expect(api.subscribe).toHaveBeenCalledTimes(1)
    expect(result.current.objects).toEqual([sceneObject])
    expect(result.current.selectedObjectIds).toEqual(['model:cube'])
    expect(result.current.position).toBe(1)
    const loaded = result.current
    rerender()
    expect(result.current).toBe(loaded)

    vi.mocked(api.objects.list).mockResolvedValue([{ ...sceneObject, key: 'renamed' }])
    vi.mocked(api.selection.get).mockResolvedValue({ objectIds: [] })
    const listener = vi.mocked(api.subscribe).mock.calls[0]![0]
    act(() => { listener() })
    await waitFor(() => expect(result.current.selectedObjectIds).toEqual([]))
    expect(result.current.objects[0]?.key).toBe('renamed')
  })
})

describe('SceneTreePanel and PrimitiveToolbar', () => {
  test('selects a scene row', async () => {
    const api = createApi()
    render(<SceneTreePanel api={api} objects={[sceneObject]} selectedObjectIds={[]} />)
    fireEvent.click(screen.getByRole('button', { name: /cube/ }))
    await waitFor(() => expect(api.selection.selectObject).toHaveBeenCalledWith({ objectId: 'model:cube' }))
  })

  test('failed unmounted models can be selected, retried, replaced, and deleted', async () => {
    const api = createApi()
    const failed = { ...sceneObject, id: 'model:broken' as const, key: 'broken', mounted: false }
    render(<SceneTreePanel api={api} objects={[failed]} selectedObjectIds={[]} assets={[dramaModel]} />)

    fireEvent.click(screen.getByRole('button', { name: /^broken/ }))
    await waitFor(() => expect(api.selection.selectObject).toHaveBeenCalledWith({ objectId: 'model:broken' }))
    fireEvent.click(screen.getByRole('button', { name: '重试 broken' }))
    await waitFor(() => expect(api.models.retry).toHaveBeenCalledWith({ objectId: 'model:broken' }))
    fireEvent.change(screen.getByRole('combobox', { name: '替换 broken' }), {
      target: { value: dramaModel.id },
    })
    await waitFor(() => expect(api.models.replace).toHaveBeenCalledWith({
      objectId: 'model:broken', assetId: dramaModel.id,
    }))
    fireEvent.click(screen.getByRole('button', { name: '删除 broken' }))
    await waitFor(() => expect(api.objects.delete).toHaveBeenCalledWith({ objectId: 'model:broken' }))
  })

  test('adds Box at the origin and opens the model library', async () => {
    const api = createApi()
    const onOpenModelLibrary = vi.fn()
    render(<PrimitiveToolbar api={api} onOpenModelLibrary={onOpenModelLibrary} />)
    fireEvent.click(screen.getByTestId('add-primitive-box'))
    await waitFor(() => expect(api.primitives.create).toHaveBeenCalledWith({
      kind: 'box',
      position: { x: 0, y: 0, z: 0 },
    }))
    fireEvent.click(screen.getByTestId('open-model-library'))
    expect(onOpenModelLibrary).toHaveBeenCalledTimes(1)
  })
})

describe('ModelLibraryDialog', () => {
  test('renders a DreamHorse dialog and imports multiple selected files with job progress', async () => {
    const api = createApi()
    const { onRefresh } = renderLibrary(api)
    expect(screen.getByRole('dialog')).toHaveAttribute('data-slot', 'dialog-content')
    const input = screen.getByTestId('model-file-input')
    expect(input).toHaveAttribute('multiple')
    expect(input).toHaveAttribute('accept', '.glb,.gltf,.fbx,.bin,image/*')
    const files = [
      new File(['gltf'], 'cube.gltf', { type: 'model/gltf+json' }),
      new File(['bin'], 'cube.bin', { type: 'application/octet-stream' }),
    ]
    fireEvent.change(input, { target: { files } })
    fireEvent.click(screen.getByRole('button', { name: '导入所选文件' }))
    await waitFor(() => expect(api.assets.importModels).toHaveBeenCalledWith({ files }))
    await waitFor(() => expect(onRefresh).toHaveBeenCalled())
    expect(api.jobs.get).toHaveBeenCalledWith({ jobId: 'job_import' })
  })

  test('places a drama model at the origin', async () => {
    const api = createApi()
    renderLibrary(api)
    fireEvent.click(await screen.findByRole('button', { name: '放置 工作区立方体' }))
    await waitFor(() => expect(api.models.create).toHaveBeenCalledWith({
      assetId: 'model_drama',
      position: { x: 0, y: 0, z: 0 },
    }))
  })

  test('renames, deletes, and publishes drama entries', async () => {
    const api = createApi()
    renderLibrary(api)
    const nameInput = await screen.findByLabelText('模型名称 工作区立方体')
    fireEvent.change(nameInput, { target: { value: '新立方体' } })
    fireEvent.click(screen.getByRole('button', { name: '重命名 工作区立方体' }))
    await waitFor(() => expect(api.assets.rename).toHaveBeenCalledWith({
      assetId: 'model_drama',
      name: '新立方体',
    }))
    fireEvent.click(screen.getByRole('button', { name: '删除 工作区立方体' }))
    await waitFor(() => expect(api.assets.delete).toHaveBeenCalledWith({ assetId: 'model_drama' }))
    fireEvent.click(screen.getByRole('button', { name: '发布 工作区立方体' }))
    await waitFor(() => expect(publishStageLibraryEntry).toHaveBeenCalledWith(
      { baseUrl: '', dramaId: 'w1' },
      'model_drama',
    ))
  })

  test('imports a global entry into the drama', async () => {
    const api = createApi()
    renderLibrary(api)
    fireEvent.click(screen.getByRole('tab', { name: '全局' }))
    const panel = await screen.findByRole('tabpanel')
    fireEvent.click(await within(panel).findByRole('button', { name: '导入 公共椅子' }))
    await waitFor(() => expect(importStageLibraryEntry).toHaveBeenCalledWith(
      { baseUrl: '', dramaId: 'w1' },
      'model_global',
    ))
  })

  test('places a global entry only after import returns its drama ID', async () => {
    const api = createApi()
    const importCompletion = deferred<ModelEntry>()
    vi.mocked(importStageLibraryEntry).mockReturnValue(importCompletion.promise)
    const storage = createStorage()
    render(
      <ModelLibraryDialog
        open
        onOpenChange={vi.fn()}
        api={api}
        assets={[dramaModel]}
        storage={storage}
        globalStorage={storage}
        baseUrl=""
        dramaId="w1"
        onRefresh={vi.fn().mockResolvedValue(undefined)}
      />,
    )
    fireEvent.click(screen.getByRole('tab', { name: '全局' }))
    const panel = await screen.findByRole('tabpanel')
    fireEvent.click(await within(panel).findByRole('button', { name: '放置 公共椅子' }))

    await act(async () => {})
    expect(importStageLibraryEntry).toHaveBeenCalledWith(
      { baseUrl: '', dramaId: 'w1' },
      'model_global',
    )
    expect(api.models.create).not.toHaveBeenCalled()

    const imported = { ...globalModel, id: 'model_drama_global' }
    await act(async () => {
      importCompletion.resolve(imported)
      await importCompletion.promise
    })
    await waitFor(() => expect(api.models.create).toHaveBeenCalledWith({
      assetId: 'model_drama_global',
      position: { x: 0, y: 0, z: 0 },
    }))
    expect(vi.mocked(importStageLibraryEntry).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(api.models.create).mock.invocationCallOrder[0]!,
    )
  })

  test('surfaces import failures and re-enables actions', async () => {
    const api = createApi()
    vi.mocked(api.assets.importModels).mockRejectedValue(new Error('导入失败'))
    renderLibrary(api)
    fireEvent.change(screen.getByTestId('model-file-input'), {
      target: { files: [new File(['glb'], 'cube.glb')] },
    })
    fireEvent.click(screen.getByRole('button', { name: '导入所选文件' }))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('导入失败'))
    expect(screen.getByRole('alert')).toHaveTextContent('导入失败')
    expect(screen.getByRole('button', { name: '导入所选文件' })).toBeEnabled()
  })
})

describe('MaterialPanel', () => {
  function renderMaterial(api = createApi(), storage = createStorage()) {
    render(
      <MaterialPanel
        api={api}
        objectId="model:cube"
        storage={storage}
        version={0}
      />,
    )
    return { api, storage }
  }

  test('updates roughness with only the changed leaf', async () => {
    const { api } = renderMaterial()
    const roughness = await screen.findByTestId('material-roughness')
    fireEvent.change(roughness, { target: { value: '0.5' } })
    await waitFor(() => expect(api.materials.update).toHaveBeenCalledWith({
      objectId: 'model:cube',
      slotId: slot.slotId,
      values: { roughness: 0.5 },
    }))
  })

  test('adds a roughness keyframe at the current position', async () => {
    const api = createApi()
    render(
      <MaterialPanel
        api={api}
        objectId="model:cube"
        storage={createStorage()}
        version={0}
      />,
    )
    fireEvent.click(await screen.findByTestId('add-material-keyframe'))
    await waitFor(() => expect(api.keyframes.set).toHaveBeenCalledWith({
      objectId: 'model:cube',
      propPath: ['materialOverrides', slot.slotKey, 'roughness'],
      at: 1,
      value: 0.35,
      snap: true,
    }))
  })

  test('renders every Task 4 scalar and texture editor', async () => {
    renderMaterial()
    await screen.findByTestId('material-roughness')
    for (const label of ['颜色', '金属度', '粗糙度', '自发光', '不透明度']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
    const textures = [
      ['mapBlobId', '基础颜色贴图'],
      ['normalMapBlobId', '法线贴图'],
      ['roughnessMapBlobId', '粗糙度贴图'],
      ['metalnessMapBlobId', '金属度贴图'],
      ['emissiveMapBlobId', '自发光贴图'],
    ] as const
    for (const [field, label] of textures) {
      expect(screen.getByTestId(`material-${field}`)).toHaveAttribute('accept', 'image/*')
      expect(screen.getByRole('button', { name: `添加 ${label} 关键帧` })).toBeInTheDocument()
    }
  })

  test.each([
    ['mapBlobId'],
    ['normalMapBlobId'],
    ['roughnessMapBlobId'],
    ['metalnessMapBlobId'],
    ['emissiveMapBlobId'],
  ] as const)('uploads %s before updating only that texture leaf', async (field) => {
    const { api, storage } = renderMaterial()
    const input = await screen.findByTestId(`material-${field}`)
    const file = new File(['image'], `${field}.png`, { type: 'image/png' })
    fireEvent.change(input, { target: { files: [file] } })
    await waitFor(() => expect(api.materials.update).toHaveBeenCalledWith({
      objectId: 'model:cube',
      slotId: slot.slotId,
      values: { [field]: 'blob_texture' },
    }))
    expect(storage.putBlob).toHaveBeenCalledWith(file)
    expect(vi.mocked(storage.putBlob).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(api.materials.update).mock.invocationCallOrder[0]!,
    )
  })

  test('keeps a committed texture when only the snapshot refresh fails', async () => {
    const api = createApi()
    const storage = createStorage()
    render(
      <MaterialPanel
        api={api}
        objectId="model:cube"
        storage={storage}
        version={0}
        onChanged={vi.fn().mockRejectedValue(new Error('refresh failed'))}
      />,
    )
    const input = await screen.findByTestId('material-mapBlobId')
    fireEvent.change(input, {
      target: { files: [new File(['image'], 'texture.png', { type: 'image/png' })] },
    })

    await waitFor(() => expect(toastError).toHaveBeenCalledWith('refresh failed'))
    expect(storage.deleteBlob).not.toHaveBeenCalled()
  })

  test('reclaims a newly uploaded texture when the material update fails', async () => {
    const { api, storage } = renderMaterial()
    vi.mocked(api.materials.update).mockRejectedValue(new Error('update failed'))
    const input = await screen.findByTestId('material-mapBlobId')
    fireEvent.change(input, {
      target: { files: [new File(['image'], 'texture.png', { type: 'image/png' })] },
    })

    await waitFor(() => expect(storage.deleteBlob).toHaveBeenCalledWith('blob_texture'))
    expect(toastError).toHaveBeenCalledWith('update failed')
  })
})

describe('StageEditorView composition', () => {
  test('uses native outline/details without duplicate host panels and scopes studio UI to the editor', async () => {
    const api = createApi()
    studioMock.api = api
    studioMock.useCameraStudio.mockImplementation(() => ({
      ready: true,
      error: undefined,
      sceneProps: {},
      api,
      flushState: vi.fn().mockResolvedValue(undefined),
    }))
    const scene: StageSceneDocument = {
      id: 'scene_1',
      dramaId: 'w1',
      name: 'Scene One',
      scope: 'drama',
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      state: { objects: {} },
      stateVersion: 1,
      libraryEntryIds: [],
    }
    vi.mocked(loadStageSceneSession).mockResolvedValue({
      scene,
      state: {
        initialState: scene.state,
        onStateChange: async () => {},
        hasUnsavedChanges: () => false,
      },
      revision: () => scene.revision,
      ownsCommit: () => false,
    })

    render(<StageEditorView sceneId="scene_1" />)

    const editor = await screen.findByTestId('stage-editor')
    expect(editor).toBeInTheDocument()
    expect(screen.queryByTestId('stage-save-status')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '立即保存' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('add-primitive-box')).not.toBeInTheDocument()
    expect(screen.queryByTestId('open-model-library')).not.toBeInTheDocument()
    expect(screen.getByText('camera-scene')).toBeInTheDocument()
    expect(screen.queryByLabelText('场景树')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('场景检查器')).not.toBeInTheDocument()
    expect(studioMock.useCameraStudio).toHaveBeenCalledWith(expect.objectContaining({
      scene: { includeDemoModel: false },
      ui: expect.objectContaining({
        hideLeftStrip: true,
        panels: { outline: true, details: true },
        portalContainer: editor,
        projectName: 'Scene One',
        locale: 'zh-CN',
      }),
    }))
    const calls = studioMock.useCameraStudio.mock.calls as unknown as Array<[
      {
        onError: (error: { message: string }) => void
        state: { onStateChange: (content: unknown) => void }
      },
    ]>
    const config = calls.at(-1)![0]
    await act(async () => { config.state.onStateChange({ objects: {} }) })
    expect(screen.queryByRole('button', { name: '立即保存' })).not.toBeInTheDocument()
    act(() => config.onError({ message: '材质贴图加载失败' }))
    expect(toastError).toHaveBeenCalledWith('材质贴图加载失败')
  })
})
