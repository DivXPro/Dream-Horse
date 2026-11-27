import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const listeners: Record<string, ((...args: unknown[]) => void)[]> = {}
  const webContents = {
    ipc: { handle: vi.fn<(channel: string, handler: (...args: unknown[]) => unknown) => void>() },
    getZoomFactor: vi.fn(() => 1),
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
    readonly setTitleBarOverlay = vi.fn()
    readonly setWindowButtonVisibility = vi.fn()
    readonly setFullScreen = vi.fn()
    readonly isFullScreen = vi.fn(() => false)
    readonly minimize = vi.fn()
    readonly close = vi.fn()
    readonly getContentBounds = vi.fn(() => ({ width: 1280, height: 800 }))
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
    nativeTheme: { shouldUseDarkColors: false, themeSource: 'system', on: vi.fn(), off: vi.fn() },
    menu: { getApplicationMenu: vi.fn() },
  }
})

vi.mock('electron', () => ({
  BrowserWindow: mocks.FakeBrowserWindow,
  shell: mocks.shell,
  nativeTheme: mocks.nativeTheme,
  Menu: mocks.menu,
}))

vi.mock('../src/camera-ipc.js', () => ({ attachCameraIpc: vi.fn() }))

import { createMainWindow } from '../src/window.js'
import { macWindowControlChannels } from '../src/window-chrome-protocol.js'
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
    ['darwin', { titleBarStyle: 'hidden', autoHideMenuBar: true }],
    ['win32', { titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000' }, autoHideMenuBar: true }],
    ['linux', { autoHideMenuBar: true }],
  ])('uses platform window chrome on %s', async (platform, options) => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: platform } }))
    await createMainWindow(runtime)
    expect(lastWindowOptions()).toMatchObject(options)
  })

  it('uses compact custom window controls on macOS', async () => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
    await createMainWindow(runtime)
    const win = lastWindowFake()!
    expect(win.setWindowButtonVisibility).toHaveBeenCalledWith(false)

    const event = { senderFrame: { parent: null, url: `${runtime.origin}/` } }
    const handler = (channel: string) => mocks.webContents.ipc.handle.mock.calls.find(([name]) => name === channel)![1]
    handler(macWindowControlChannels.minimize)(event)
    handler(macWindowControlChannels.toggleFullScreen)(event)
    handler(macWindowControlChannels.close)(event)
    expect(win.minimize).toHaveBeenCalledTimes(1)
    expect(win.setFullScreen).toHaveBeenCalledWith(true)
    expect(win.close).toHaveBeenCalledTimes(1)

    expect(() => handler(macWindowControlChannels.minimize)({
      senderFrame: { parent: null, url: 'https://example.com/' },
    })).toThrow()
    expect(win.minimize).toHaveBeenCalledTimes(1)
  })

  it('opens the existing Windows application submenu at the renderer button', async () => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'win32' } }))
    const popup = vi.fn()
    mocks.menu.getApplicationMenu.mockReturnValue({
      items: [{ label: '&File', enabled: true, visible: true, submenu: { popup } }],
    })
    await createMainWindow(runtime)
    const event = { senderFrame: { parent: null, url: `${runtime.origin}/` } }
    const handler = (channel: string) => mocks.webContents.ipc.handle.mock.calls.find(([name]) => name === channel)![1]
    expect(handler('desktop-chrome:list-menu')(event)).toEqual([{ index: 0, label: 'File' }])
    handler('desktop-chrome:open-menu')(event, 0, 10, 32)
    expect(popup).toHaveBeenCalledWith({ window: lastWindowFake(), x: 10, y: 32 })
    expect(() => handler('desktop-chrome:open-menu')({ senderFrame: { parent: null, url: 'https://example.com/' } }, 0, 10, 32)).toThrow()
    expect(popup).toHaveBeenCalledTimes(1)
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
