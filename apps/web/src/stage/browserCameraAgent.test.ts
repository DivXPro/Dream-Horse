import { beforeEach, expect, test, vi } from 'vitest'
import { CameraAgentError, cameraEditorHeader } from '@dreamloom/script-core/camera-agent'
import { attachBrowserCameraEditor, browserCameraChatHeaders, connectBrowserCamera } from './browserCameraAgent.js'
import { runCameraAgentCommand } from './cameraAgent.js'

vi.mock('./cameraAgent.js', () => ({ runCameraAgentCommand: vi.fn() }))

class Socket extends EventTarget {
  static OPEN = 1
  static instances: Socket[] = []
  readyState = Socket.OPEN

  constructor(readonly url: URL) {
    super()
    Socket.instances.push(this)
  }

  receive(event: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(event) }))
  }

  close() {
    this.readyState = 3
    this.dispatchEvent(new Event('close'))
  }
}

beforeEach(() => { Socket.instances = [] })

test('keeps the tab connected, flushes the old editor, and waits for the copy to mount before acknowledging open', async () => {
  vi.stubGlobal('WebSocket', Socket)
  const posted: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url, request?: RequestInit) => {
    posted.push(JSON.parse(String(request?.body)))
    return new Response(null, { status: 204 })
  }))
  const makeEditor = (sceneId: string, name: string) => {
    const editor = { api: {}, sceneProps: {}, flushState: vi.fn(async () => {}), setReadOnly: vi.fn(async () => {}) }
    const detach = attachBrowserCameraEditor({ dramaId: 'drama', sceneId, name }, () => editor as never, () => {}, {}, () => {})
    return { editor, detach }
  }
  const source = makeEditor('source', 'Base stage')
  const navigate = vi.fn(() => source.detach())
  const disconnect = connectBrowserCamera('drama', navigate)
  let detachCopy = () => {}
  try {
    const socket = Socket.instances[0]!
    expect(socket.url.pathname).toBe('/api/dramas/drama/stage-agent')
    const headers = browserCameraChatHeaders('drama')
    socket.receive({ type: 'ready', editorId: 'tab-id' })
    await expect(headers).resolves.toEqual({ [cameraEditorHeader]: 'tab-id' })

    vi.mocked(runCameraAgentCommand).mockResolvedValueOnce({
      type: 'inspect', sceneId: 'source', name: 'Base stage', revision: 1, activeCameraId: null, cameras: [],
    })
    socket.receive({ type: 'command', request: {
      id: 1, dramaId: 'drama', sceneId: 'source', turnId: 'turn', command: { type: 'inspect' },
    } })
    await vi.waitFor(() => expect(posted.at(-1)).toMatchObject({ id: 1, result: { sceneId: 'source' } }))

    socket.receive({ type: 'command', request: {
      id: 2, dramaId: 'drama', sceneId: 'copy', turnId: 'turn', command: { type: 'openStage', sceneId: 'copy' },
    } })
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('copy'))
    expect(source.editor.flushState).toHaveBeenCalledTimes(1)
    expect(source.editor.setReadOnly.mock.calls).toEqual([[true], [false]])
    expect(posted).not.toContainEqual(expect.objectContaining({ id: 2 }))

    const copy = makeEditor('copy', 'Rainy stage')
    detachCopy = copy.detach
    await vi.waitFor(() => expect(posted.slice(2)).toEqual([
      { type: 'scene', sceneId: null }, { type: 'scene', sceneId: 'copy' },
      { id: 2, result: { type: 'openStage', sceneId: 'copy', name: 'Rainy stage' } },
    ]))
    expect(Socket.instances).toHaveLength(1)

    vi.mocked(runCameraAgentCommand).mockResolvedValueOnce({ type: 'editStage', sceneId: 'copy', revision: 2,
      operation: { type: 'placePrimitive', kind: 'box', objectId: 'model:Shelter', position: { x: 0, y: 0, z: 0 } } })
    socket.receive({ type: 'command', request: { id: 3, dramaId: 'drama', sceneId: 'copy', turnId: 'turn', command: {
      type: 'editStage', sceneId: 'copy', expectedRevision: 1, operation: { type: 'placePrimitive', kind: 'box', position: { x: 0, y: 0, z: 0 } },
    } } })
    await vi.waitFor(() => expect(posted.at(-1)).toMatchObject({ id: 3, result: { sceneId: 'copy', revision: 2 } }))
    expect(copy.editor.flushState).toHaveBeenCalledTimes(1)

    const pipe = { code: 'CAPABILITY_UNAVAILABLE', message: 'READ_ONLY', command: 'solid' }
    vi.mocked(runCameraAgentCommand).mockRejectedValueOnce(new CameraAgentError('COMMAND_FAILED', pipe))
    socket.receive({ type: 'command', request: { id: 4, dramaId: 'drama', sceneId: 'copy', turnId: 'turn',
      command: { type: 'validatePipe', sceneId: 'copy', script: 'p = solid("result = box(1,1,1)")' },
    } })
    await vi.waitFor(() => expect(posted.at(-1)).toEqual({ id: 4, error: 'COMMAND_FAILED', pipe }))
  } finally {
    disconnect?.()
    detachCopy()
    source.detach()
    vi.unstubAllGlobals()
  }
})

test.each(['turnEnded', 'detach'])('%s revokes an active lease before unlock and prevents queued edits', async (event) => {
  vi.stubGlobal('WebSocket', Socket)
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })))
  const editor = { flushState: vi.fn(), setReadOnly: vi.fn(async () => {}) }
  const detach = attachBrowserCameraEditor({ dramaId: 'drama', sceneId: 'scene', name: 'Stage' },
    () => editor as never, () => {}, {}, () => {})
  const disconnect = connectBrowserCamera('drama', vi.fn())
  let active: AbortSignal | undefined
  const run = vi.mocked(runCameraAgentCommand).mockReset()
  run.mockImplementation(async (_, __, ___, ____, signal) => {
    active = signal
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
    throw new CameraAgentError('ABORTED')
  })
  try {
    const socket = Socket.instances[0]!
    socket.receive({ type: 'ready', editorId: 'tab-id' })
    await browserCameraChatHeaders('drama')
    for (const id of [1, 2]) socket.receive({ type: 'command', request: {
      id, dramaId: 'drama', sceneId: 'scene', turnId: 'turn',
      command: { type: 'validatePipe', sceneId: 'scene', script: 'a = mesh()' },
    } })
    await vi.waitFor(() => expect(active).toBeDefined())
    socket.receive({ type: 'turnEnded', turnId: 'other' })
    expect(active?.aborted).toBe(false)
    if (event === 'detach') detach()
    else socket.receive({ type: 'turnEnded', turnId: 'turn' })
    expect(active?.aborted).toBe(true)
    await vi.waitFor(() => expect(editor.setReadOnly.mock.calls).toEqual([[true], [false]]))
    expect(run).toHaveBeenCalledOnce()
  } finally {
    disconnect?.()
    detach()
    vi.unstubAllGlobals()
  }
})
