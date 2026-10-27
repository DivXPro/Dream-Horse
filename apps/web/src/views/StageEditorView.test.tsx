import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import {
  createMemoryEntityStore,
  createWorkspaceSession,
  seedFeatureFilm,
  seedFeatureFilmEntities,
} from '@dreamloom/script-core'
import type { StageSceneDocument } from '@dreamloom/script-core'
import { beforeEach, expect, test, vi } from 'vitest'
import { AppRuntimeContext } from '../runtime.js'
import type { AppRuntime } from '../runtime.js'
import { getStageScene, listStageScenes, publishStageScene, updateStageScene } from '../stage/api.js'
import { StageEditorView } from './StageEditorView.js'
import { WorkspaceStageView } from './WorkspaceStageView.js'

type StudioConfig = {
  project: string
  state: { initialState: unknown; onStateChange: (content: unknown) => void }
}

const camera = vi.hoisted(() => {
  const state = {
    boot: undefined as StudioConfig | undefined,
    history: [] as StudioConfig[],
    flushState: vi.fn(),
    reset: vi.fn(),
  }
  state.reset.mockImplementation(async () => { state.boot = undefined })
  return state
})

vi.mock('@dreamerbird/camera-studio', () => ({
  CameraScene: ({ project }: { project: { id: string } }) => (
    <div data-testid="camera-scene">{project.id}</div>
  ),
  useCameraStudio: (config: StudioConfig) => {
    if (!camera.boot) {
      camera.boot = config
      camera.history.push(config)
    }
    return {
      ready: true,
      error: undefined,
      sceneProps: { project: { id: camera.boot.project } },
      flushState: camera.flushState,
    }
  },
  registerModelPicker: vi.fn(),
  unregisterModelPicker: vi.fn(),
  resetCameraStudio: camera.reset,
}))

vi.mock('../stage/api.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../stage/api.js')>(),
  getStageScene: vi.fn(),
  listStageScenes: vi.fn(),
  publishStageScene: vi.fn(),
  updateStageScene: vi.fn(),
}))

const scenes: Record<string, StageSceneDocument> = {
  scene_A: {
    id: 'scene_A', workspaceId: 'w1', name: 'Scene A', scope: 'workspace',
    revision: 1, createdAt: 100, updatedAt: 100, state: { scene: 'A' },
    stateVersion: 1, libraryEntryIds: [],
  },
  scene_B: {
    id: 'scene_B', workspaceId: 'w1', name: 'Scene B', scope: 'workspace',
    revision: 4, createdAt: 200, updatedAt: 200, state: { scene: 'B' },
    stateVersion: 1, libraryEntryIds: [],
  },
}

const runtime: AppRuntime = {
  workspaceId: 'w1',
  session: createWorkspaceSession({ ...seedFeatureFilm(), workspaceId: 'w1' }),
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

beforeEach(() => {
  vi.clearAllMocks()
  camera.boot = undefined
  camera.history = []
  camera.flushState.mockReset().mockResolvedValue(undefined)
  camera.reset.mockClear()
  vi.mocked(getStageScene).mockImplementation(async (_options, sceneId) => scenes[sceneId]!)
  vi.mocked(listStageScenes).mockResolvedValue([scenes.scene_A!])
  vi.mocked(publishStageScene).mockResolvedValue(scenes.scene_A!)
  vi.mocked(updateStageScene).mockImplementation(async (_options, sceneId, update) => ({
    ...scenes[sceneId]!,
    state: update.state,
    revision: scenes[sceneId]!.revision + 1,
  }))
})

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
    camera.history[2]!.state.onStateChange({ scene: 'A-current' })
  })
  expect(updateStageScene).toHaveBeenLastCalledWith(
    { baseUrl: '', workspaceId: 'w1' },
    'scene_A',
    { name: 'Scene A', state: { scene: 'A-current' }, expectedRevision: 1 },
  )
})

test('scene A exit flush rejection still resets A and lets scene B boot with its own callback', async () => {
  const failure = new Error('save failed during exit')
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  const view = render(editor('scene_A'))
  try {
    expect(await screen.findByTestId('camera-scene')).toHaveTextContent('stage:scene_A')
    camera.flushState.mockRejectedValueOnce(failure)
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
      camera.history[1]!.state.onStateChange({ scene: 'B-current' })
    })
    expect(updateStageScene).toHaveBeenLastCalledWith(
      { baseUrl: '', workspaceId: 'w1' },
      'scene_B',
      { name: 'Scene B', state: { scene: 'B-current' }, expectedRevision: 4 },
    )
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
  const saving = deferred<StageSceneDocument>()
  vi.mocked(updateStageScene).mockReturnValueOnce(saving.promise)
  const view = render(editor('scene_A'))
  expect(await screen.findByTestId('camera-scene')).toHaveTextContent('stage:scene_A')
  await act(async () => {
    camera.history[0]!.state.onStateChange({ scene: 'A-latest' })
  })
  view.rerender(<WorkspaceStageView workspaceId="w1" />)
  await requestPublish()

  expect(publishStageScene).not.toHaveBeenCalled()
  await act(async () => {
    saving.resolve({ ...scenes.scene_A!, state: { scene: 'A-latest' }, revision: 2 })
  })
  await waitFor(() => expect(publishStageScene).toHaveBeenCalledWith(
    { baseUrl: '', workspaceId: 'w1' },
    'scene_A',
  ))
})

test('failed scene-exit flush blocks publish but does not block the next scene boot', async () => {
  const failure = new Error('exit save unavailable')
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  const view = render(editor('scene_A'))
  try {
    expect(await screen.findByTestId('camera-scene')).toHaveTextContent('stage:scene_A')
    camera.flushState.mockRejectedValueOnce(failure)
    view.rerender(<WorkspaceStageView workspaceId="w1" />)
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
