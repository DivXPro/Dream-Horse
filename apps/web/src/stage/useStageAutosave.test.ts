import { act, renderHook } from '@testing-library/react'
import type { StageSceneDocument } from '@dreamloom/script-core'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { LibraryError, updateStageScene } from './api.js'
import { useStageAutosave } from './useStageAutosave.js'

vi.mock('./api.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./api.js')>(),
  updateStageScene: vi.fn(),
}))

const scene: StageSceneDocument = {
  id: 'scene_1',
  workspaceId: 'w1',
  name: 'Scene One',
  scope: 'workspace',
  revision: 1,
  createdAt: 100,
  updatedAt: 100,
  state: { objects: {} },
  stateVersion: 1,
  libraryEntryIds: [],
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function savedScene(revision: number, state: unknown): StageSceneDocument {
  return { ...scene, revision, updatedAt: revision * 100, state }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(updateStageScene).mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useStageAutosave', () => {
  test('serializes saves and preserves a newer edit made while an older save is in flight', async () => {
    const first = deferred<StageSceneDocument>()
    const second = deferred<StageSceneDocument>()
    vi.mocked(updateStageScene)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
    const firstState = { objects: { old: { position: [1, 0, 0] } } }
    const newerState = { objects: { new: { position: [2, 0, 0] } } }
    const { result } = renderHook(() => useStageAutosave(scene))

    await act(async () => {
      result.current.onStateChange(firstState)
    })
    expect(updateStageScene).toHaveBeenCalledTimes(1)
    expect(updateStageScene).toHaveBeenNthCalledWith(1,
      { baseUrl: '/api', workspaceId: 'w1' },
      'scene_1',
      { name: 'Scene One', state: firstState, expectedRevision: 1 },
    )

    await act(async () => {
      result.current.onStateChange(newerState)
    })
    expect(result.current.status).toBe('dirty')
    expect(updateStageScene).toHaveBeenCalledTimes(1)

    await act(async () => {
      first.resolve(savedScene(2, firstState))
      await first.promise
    })
    expect(updateStageScene).toHaveBeenCalledTimes(2)
    expect(updateStageScene).toHaveBeenNthCalledWith(2,
      { baseUrl: '/api', workspaceId: 'w1' },
      'scene_1',
      { name: 'Scene One', state: newerState, expectedRevision: 2 },
    )

    await act(async () => {
      second.resolve(savedScene(5, newerState))
      await second.promise
    })
    expect(result.current.status).toBe('saved')
  })

  test('keeps failed state dirty for an explicit retry', async () => {
    const failedState = { objects: { retry: { visible: true } } }
    vi.mocked(updateStageScene)
      .mockRejectedValueOnce(new LibraryError('network', 'offline'))
      .mockResolvedValueOnce(savedScene(2, failedState))
    const { result } = renderHook(() => useStageAutosave(scene))

    await act(async () => {
      result.current.onStateChange(failedState)
    })
    expect(result.current.status).toBe('error')
    expect(result.current.error).toMatchObject({ code: 'network' })

    await act(async () => {
      await result.current.retry()
    })
    expect(updateStageScene).toHaveBeenCalledTimes(2)
    expect(updateStageScene).toHaveBeenLastCalledWith(
      { baseUrl: '/api', workspaceId: 'w1' },
      'scene_1',
      { name: 'Scene One', state: failedState, expectedRevision: 1 },
    )
    expect(result.current.status).toBe('saved')
  })

  test('surfaces revision conflicts without overwriting or clearing the local edit', async () => {
    const localState = { objects: { local: { visible: true } } }
    vi.mocked(updateStageScene).mockRejectedValue(
      new LibraryError('conflict', 'scene was modified elsewhere', { status: 409 }),
    )
    const { result } = renderHook(() => useStageAutosave(scene))

    await act(async () => {
      result.current.onStateChange(localState)
    })
    expect(result.current.status).toBe('conflict')

    await act(async () => {
      await result.current.flush()
      await result.current.retry()
      result.current.onStateChange({ objects: { later: {} } })
    })
    expect(updateStageScene).toHaveBeenCalledTimes(1)
    expect(result.current.status).toBe('conflict')
  })
})
