import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const listeners: Record<string, ((...args: unknown[]) => void)[]> = {}
  const webContents = {
    session: {
      webRequest: {
        onBeforeSendHeaders: vi.fn(),
      },
    },
    setWindowOpenHandler: vi.fn(),
    on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
      ;(listeners[event] ??= []).push(cb)
    }),
    loadURL: vi.fn(() => Promise.resolve()),
  }
  class FakeBrowserWindow {
    static instances: FakeBrowserWindow[] = []
    readonly webContents = webContents
    readonly once = vi.fn()
    readonly loadURL = vi.fn(() => Promise.resolve())
    constructor(public readonly options: unknown) {
      FakeBrowserWindow.instances.push(this)
    }
  }
  return {
    FakeBrowserWindow,
    listeners,
    webContents,
    shell: { openExternal: vi.fn(() => Promise.resolve()) },
  }
})

vi.mock('electron', () => ({
  BrowserWindow: mocks.FakeBrowserWindow,
  shell: mocks.shell,
}))

vi.mock('../src/camera-ipc.js', () => ({ attachCameraIpc: vi.fn() }))

import { createMainWindow } from '../src/window.js'
import type { DesktopRuntime } from '../src/runtime.js'

const runtime: DesktopRuntime = {
  origin: 'http://127.0.0.1:4173',
  token: 'test-token-abc123',
  close: async () => {},
}

type WindowOptions = { webPreferences: Record<string, unknown> }

function lastWindowOptions(): WindowOptions {
  const instances = mocks.FakeBrowserWindow.instances
  expect(instances.length).toBeGreaterThan(0)
  return instances[instances.length - 1]!.options as WindowOptions
}

function lastWindowFake() {
  const instances = mocks.FakeBrowserWindow.instances
  return instances[instances.length - 1]
}

beforeEach(() => {
  mocks.FakeBrowserWindow.instances = []
  for (const key of Object.keys(mocks.listeners)) delete mocks.listeners[key]
  vi.clearAllMocks()
})

afterEach(() => vi.unstubAllGlobals())

describe('createMainWindow', () => {
  it.each([
    ['darwin', { titleBarStyle: 'hidden', titleBarOverlay: true, autoHideMenuBar: true }],
    ['win32', { autoHideMenuBar: false }],
    ['linux', { autoHideMenuBar: true }],
  ])('uses platform window chrome on %s', async (platform, options) => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: platform } }))
    await createMainWindow(runtime)
    expect(lastWindowOptions()).toMatchObject(options)
  })

  it('creates BrowserWindow with hardened webPreferences only', async () => {
    await createMainWindow(runtime)
    expect(mocks.FakeBrowserWindow.instances).toHaveLength(1)
    expect(lastWindowOptions().webPreferences).toEqual({
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
      preload: expect.stringMatching(/camera-preload\.cjs$/),
    })
    expect(lastWindowFake()!.loadURL).toHaveBeenCalledWith(runtime.origin)
  })

  it('injects the local token only for requests under runtime.origin', async () => {
    await createMainWindow(runtime)
    const spy = mocks.webContents.session.webRequest.onBeforeSendHeaders
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy).toHaveBeenCalledWith({
      urls: [`${runtime.origin}/*`, `${runtime.origin.replace(/^http/, 'ws')}/*`],
    }, expect.any(Function))

    const [, listener] = spy.mock.calls[0]!
    const details = { requestHeaders: { Accept: '*/*' } }
    let result: unknown = null
    ;(listener as (d: typeof details, cb: (r: unknown) => void) => void)(details, (r) => {
      result = r
    })
    expect(result).toEqual({
      requestHeaders: { Accept: '*/*', 'X-DreamLoom-Local-Token': runtime.token },
    })
  })

  it('skips token injection for the dev-shell placeholder runtime (empty token)', async () => {
    await createMainWindow({ ...runtime, token: '' })
    expect(mocks.webContents.session.webRequest.onBeforeSendHeaders).not.toHaveBeenCalled()
    expect(lastWindowFake()!.loadURL).toHaveBeenCalledWith(runtime.origin)
  })

  it('denies window.open, hands only https: URLs to the system browser', async () => {
    await createMainWindow(runtime)
    expect(mocks.webContents.setWindowOpenHandler).toHaveBeenCalledTimes(1)
    const handler = mocks.webContents.setWindowOpenHandler.mock.calls[0]![0] as (d: {
      url: string
    }) => { action: string }

    expect(handler({ url: 'https://example.com/docs' })).toEqual({ action: 'deny' })
    expect(mocks.shell.openExternal).toHaveBeenCalledWith('https://example.com/docs')

    for (const url of [
      'http://example.com/page',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,<script>1</script>',
      'not a url',
    ]) {
      mocks.shell.openExternal.mockClear()
      expect(handler({ url })).toEqual({ action: 'deny' })
      expect(mocks.shell.openExternal).not.toHaveBeenCalled()
    }
  })

  it('blocks will-navigate away from runtime.origin', async () => {
    await createMainWindow(runtime)
    const handlers = mocks.listeners['will-navigate']
    expect(handlers).toHaveLength(1)
    const onWillNavigate = handlers![0]!

    const stayEvent = { preventDefault: vi.fn() }
    onWillNavigate(stayEvent, `${runtime.origin}/drama/1`)
    onWillNavigate(stayEvent, runtime.origin)
    expect(stayEvent.preventDefault).not.toHaveBeenCalled()

    for (const url of ['https://evil.example/', 'http://127.0.0.1:4173.evil.example/']) {
      const leaveEvent = { preventDefault: vi.fn() }
      onWillNavigate(leaveEvent, url)
      expect(leaveEvent.preventDefault).toHaveBeenCalledTimes(1)
    }
  })
})
