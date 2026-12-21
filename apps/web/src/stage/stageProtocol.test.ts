import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { SharedWorkbench, WorkbenchHandle, WritableLibrarySource } from '@dreamerbird/workbench'
import { mountStageStudio } from './mountStageStudio.js'
import { joinStageProtocol, useStageConnection, useStageProtocol } from './stageProtocol.js'
import type { StageSceneSession } from './sceneSync.js'

const { watch, connect, workbench, viewport } = vi.hoisted(() => ({
  watch: vi.fn(), connect: vi.fn(), workbench: vi.fn(), viewport: vi.fn(() => null),
}))
vi.mock('./sceneSync.js', () => ({ watchStageScene: watch }))
vi.mock('@dreamerbird/workbench', () => ({
  connectSharedWorkbench: connect, useWorkbench: workbench, WorkbenchViewport: viewport,
}))
vi.mock('./stageObjectNames.js', () => ({ useStageObjectNames: vi.fn() }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const binding = { sessionId: 'session', incarnation: 'project', revision: 0, hostRevision: 5 }

function server() {
  const stop = vi.fn()
  watch.mockReturnValue(stop)
  const events = { revision: 0, expired: false, denyWrites: false }
  const calls: string[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    if (url === '/scene/sessions') {
      calls.push(body.resume ?? 'bind')
      events.expired = false
      return Response.json(binding)
    }
    expect(url).toBe('/scene/protocol')
    expect(new Headers(init.headers).get('X-Scene-Client')).toBe(binding.sessionId)
    expect(body.protocol).toBe(4)
    calls.push(body.request.kind)
    if (events.expired || events.denyWrites && body.request.kind === 'acquire') return new Response(null, { status: 403 })
    const cursor = { scene: 'scene', incarnation: binding.incarnation, revision: events.revision }
    return Response.json({
      ok: true,
      snapshot: { ...cursor, versions: {}, state: { value: events.revision } },
      status: { ...cursor, canEdit: true, access: {}, leases: [], peers: [] },
    })
  })
  return { events, calls, stop }
}

test('joins through the SDK, resumes the same actor and refreshes at the authority revision', async () => {
  const { events, calls, stop } = server()
  const client = await joinStageProtocol('/scene')
  try {
    expect(client.view().snapshot?.state).toEqual({ value: 0 })
    events.expired = true
    events.revision = 2
    watch.mock.calls[0]![1](101)
    await waitFor(() => expect(client.view().snapshot?.state).toEqual({ value: 2 }))
    expect(calls).toEqual(['bind', 'snapshot', 'presence', 'presence', 'session', 'presence', 'snapshot'])
    events.denyWrites = true
    expect(await client.begin([{ uid: 'box', source: 'target | position(1,2,3)' }], 2)).toMatchObject({ ok: false, code: 'DENIED' })
    expect(calls.at(-1)).toBe('acquire')
    expect(calls.filter(kind => kind === 'acquire')).toHaveLength(1)
  } finally {
    await client.close()
  }
  expect(stop).toHaveBeenCalledOnce()
  expect(calls.at(-1)).toBe('leave')
})

test('keeps the binding on rerender and closes the editor before leaving the scene', async () => {
  const { calls } = server()
  const client = await joinStageProtocol('/scene')
  const close = vi.fn(() => client.close())
  const editor = { client, close } as unknown as SharedWorkbench
  connect.mockResolvedValue(editor)
  const { result, rerender, unmount } = renderHook(() => useStageConnection({ ready: true } as WorkbenchHandle, client))
  expect(result.current).toBeUndefined()
  await waitFor(() => expect(result.current).toBe(editor))
  rerender()
  expect(connect).toHaveBeenCalledOnce()
  act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })) })
  expect(close).not.toHaveBeenCalled()
  unmount()
  expect(close).toHaveBeenCalledOnce()
  expect(calls.at(-1)).toBe('leave')
})

test('skips legacy scenes and closes a late join after unmount', async () => {
  const { calls } = server()
  const { rerender, unmount } = renderHook((session: StageSceneSession) => useStageProtocol('/scene', session),
    { initialProps: { protocol: 3 } as StageSceneSession })
  expect(calls).toEqual([])
  rerender({ protocol: 4 } as StageSceneSession)
  unmount()
  await waitFor(() => expect(calls.at(-1)).toBe('leave'))
})

test('uses the drama library for textures and rejects unrelated asset paths', async () => {
  server()
  const client = await joinStageProtocol('/scene')
  const id = 'a'.repeat(64)
  const storage = {
    putBlob: vi.fn().mockResolvedValue(id),
    getBlobUrl: vi.fn().mockResolvedValue('/library/' + id),
  } as unknown as WritableLibrarySource
  connect.mockResolvedValue({ client, close: client.close })
  const { result, unmount } = renderHook(() => useStageConnection({ ready: true } as WorkbenchHandle, client, storage))
  await waitFor(() => expect(result.current).toBeDefined())
  const textures = connect.mock.calls[0]![2]
  try {
    const image = { close: vi.fn() }
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(image))
    const file = new File(['png'], 'material.png', { type: 'image/png' })
    expect(await textures.upload(file)).toBe(id)
    expect(image.close).toHaveBeenCalledOnce()
    expect(storage.putBlob).toHaveBeenCalledWith(file)
    await expect(textures.read('../other')).rejects.toThrow()
    expect(storage.getBlobUrl).not.toHaveBeenCalled()
    const request = vi.fn().mockResolvedValue(new Response('png'))
    vi.stubGlobal('fetch', request)
    expect((await textures.read(id)).size).toBe(3)
    expect(request).toHaveBeenCalledWith('/library/' + id)
  } finally {
    unmount()
  }
})

test('desktop waits for the protected viewport and strips stale saves and agent bridges', async () => {
  server()
  const client = await joinStageProtocol('/scene')
  const editor = {
    client,
    close: client.close,
    view: () => undefined,
    subscribe: () => () => {},
  }
  const handle = { ready: true, api: { ready: Promise.resolve() }, sceneProps: {} }
  workbench.mockReturnValue(handle)
  let finish!: () => void
  connect.mockImplementation(() => new Promise(resolve => { finish = () => resolve(editor) }))
  let mount!: ReturnType<typeof mountStageStudio>
  await act(async () => {
    mount = mountStageStudio(document.createElement('div'), {
      state: { initialState: { value: 999 }, onStateChange: vi.fn() },
      agent: { exposeGlobal: true },
    }, undefined, undefined, client)
  })
  try {
    expect(viewport).not.toHaveBeenCalled()
    expect(workbench.mock.calls[0]![0]).toEqual({ sync: false, state: { initialState: { value: 0 } } })
    await act(async () => finish())
    expect(await mount.open()).toBe(handle)
    expect(mount.connection()).toBe(editor)
    expect(viewport.mock.calls[0]).toContainEqual(expect.objectContaining({ collaboration: editor }))
  } finally {
    act(() => mount.unmount())
  }
  expect(client.isClosed()).toBe(true)
})
