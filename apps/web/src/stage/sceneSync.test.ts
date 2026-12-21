import { afterEach, expect, test, vi } from 'vitest'
import { activateStageProtocol, StageActivationUncertain, loadStageSceneSession } from './sceneSync.js'

const scene = { id: 'scene', revision: 1, state: { value: 1 } }
const snapshot = (protocol: 3 | 4, collaboration = false) => Response.json(
  { scene, protocol, collaboration, canEdit: true }, { headers: { ETag: '"1"' } },
)

afterEach(() => vi.unstubAllGlobals())

test('protocol 4 never sends a legacy scene write', async () => {
  const request = vi.fn().mockResolvedValue(snapshot(4))
  vi.stubGlobal('fetch', request)
  const session = await loadStageSceneSession('/scene')
  expect(session.protocol).toBe(4)
  expect(session.collaboration).toBe(true)
  await expect(session.state.onStateChange({ value: 2 })).rejects.toThrow()
  expect(request).toHaveBeenCalledTimes(1)
})

test('protocol 3 retains snapshot patch saving', async () => {
  const request = vi.fn().mockResolvedValueOnce(snapshot(3)).mockResolvedValueOnce(
    new Response(null, { status: 204, headers: { ETag: '"2"' } }),
  )
  vi.stubGlobal('fetch', request)
  const session = await loadStageSceneSession('/scene')
  await session.state.onStateChange({ value: 2 })
  expect(request.mock.calls[1]?.[1]?.method).toBe('PATCH')
  expect(session.revision()).toBe(2)
  expect(session.state.hasUnsavedChanges()).toBe(false)
})

test('disposing a session aborts an in-flight write and blocks queued writes', async () => {
  const request = vi.fn().mockResolvedValueOnce(snapshot(3)).mockImplementationOnce((_url, init) =>
    new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))),
  )
  vi.stubGlobal('fetch', request)
  const session = await loadStageSceneSession('/scene')
  const first = session.state.onStateChange({ value: 2 })
  const second = session.state.onStateChange({ value: 3 })
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  session.dispose?.()
  await expect(first).rejects.toThrow('aborted')
  await expect(second).rejects.toThrow()
  expect(request).toHaveBeenCalledTimes(2)
})

test('a stale preflight never activates another revision', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ revision: 2 }))
  vi.stubGlobal('fetch', request)
  await expect(activateStageProtocol('/scene', 1)).rejects.toThrow('revision')
  expect(request).toHaveBeenCalledTimes(1)
})

test('a lost activation acknowledgement is reconciled without replay', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ revision: 1 }))
    .mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce(snapshot(4))
  vi.stubGlobal('fetch', request)
  expect((await activateStageProtocol('/scene', 1)).protocol).toBe(4)
  expect(request.mock.calls.map(([url]) => url)).toEqual(['/scene/preflight', '/scene/activate', '/scene'])
  expect(request.mock.calls[1]?.[1]?.headers['If-Match']).toBe('"1"')
})

test('an unknown activation result keeps the old editor locked', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json({ revision: 1 })).mockRejectedValue(new Error('offline'))
  vi.stubGlobal('fetch', request)
  await expect(activateStageProtocol('/scene', 1)).rejects.toBeInstanceOf(StageActivationUncertain)
})
