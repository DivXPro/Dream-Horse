import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const listeners: Record<string, ((...args: unknown[]) => void)[]> = {}
  const windowListeners: Record<string, ((...args: unknown[]) => void)[]> = {}
  const primaryDisplay = { id: 1, label: 'Built-in Display', workArea: { x: 0, y: 0, width: 1280, height: 800 } }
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
    send: vi.fn(),
    loadURL: vi.fn(() => Promise.resolve()),
  }
  class FakeBrowserWindow {
    static instances: FakeBrowserWindow[] = []
    readonly webContents = webContents
    readonly once = vi.fn()
    readonly on = vi.fn((event: string, cb: (...args: unknown[]) => void) => {
      ;(windowListeners[event] ??= []).push(cb)
    })
    readonly setTitleBarOverlay = vi.fn()
    readonly setWindowButtonVisibility = vi.fn()
    readonly getContentBounds = vi.fn(() => ({ width: 1280, height: 800 }))
    readonly isFullScreen = vi.fn(() => this.fullScreen)
    readonly isMaximized = vi.fn(() => this.maximized)
    readonly isFocused = vi.fn(() => this.focused)
    readonly isDestroyed = vi.fn(() => false)
    readonly getBounds = vi.fn(() => this.bounds)
    readonly setBounds = vi.fn((bounds: typeof this.bounds) => { this.bounds = bounds })
    readonly setFullScreen = vi.fn((fullScreen: boolean) => { this.fullScreen = fullScreen })
    readonly maximize = vi.fn(() => { this.maximized = true })
    readonly unmaximize = vi.fn(() => { this.maximized = false })
    readonly minimize = vi.fn()
    readonly close = vi.fn()
    readonly loadURL = vi.fn(() => Promise.resolve())
    fullScreen = false
    maximized = false
    focused = true
    bounds = { x: 100, y: 80, width: 1280, height: 800 }
    constructor(public readonly options: unknown) {
      FakeBrowserWindow.instances.push(this)
    }
  }
  return {
    FakeBrowserWindow,
    listeners,
    windowListeners,
    webContents,
    shell: { openExternal: vi.fn(() => Promise.resolve()) },
    nativeTheme: { shouldUseDarkColors: false, themeSource: 'system', on: vi.fn(), off: vi.fn() },
    menu: { getApplicationMenu: vi.fn() },
    primaryDisplay,
    screen: {
      getDisplayMatching: vi.fn((_bounds: typeof primaryDisplay.workArea) => primaryDisplay),
      getAllDisplays: vi.fn(() => [primaryDisplay]),
      on: vi.fn<(event: string, cb: () => void) => void>(),
      off: vi.fn(),
    },
    attachDesktopUpdates: vi.fn(),
  }
})

vi.mock('electron', () => ({
  BrowserWindow: mocks.FakeBrowserWindow,
  shell: mocks.shell,
  nativeTheme: mocks.nativeTheme,
  Menu: mocks.menu,
  screen: mocks.screen,
}))

vi.mock('../src/camera-ipc.js', () => ({ attachCameraIpc: vi.fn() }))
vi.mock('../src/updater.js', () => ({ attachDesktopUpdates: mocks.attachDesktopUpdates }))

import { createMainWindow } from '../src/window.js'
import type { DesktopRuntime } from '../src/runtime.js'
import { windowControlsChannels } from '../src/window-controls-protocol.js'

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
  for (const key of Object.keys(mocks.windowListeners)) delete mocks.windowListeners[key]
  vi.clearAllMocks()
  mocks.screen.getAllDisplays.mockReturnValue([mocks.primaryDisplay])
  mocks.screen.getDisplayMatching.mockReturnValue(mocks.primaryDisplay)
})

afterEach(() => vi.unstubAllGlobals())

describe('createMainWindow', () => {
  it.each([
    ['darwin', { titleBarStyle: 'hidden', titleBarOverlay: true, autoHideMenuBar: true }],
    ['win32', { titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000' }, autoHideMenuBar: true }],
    ['linux', { autoHideMenuBar: true }],
  ])('uses platform window chrome on %s', async (platform, options) => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: platform } }))
    await createMainWindow(runtime)
    expect(lastWindowOptions()).toMatchObject(options)
  })

  it('hides the native macOS buttons in favor of custom controls', async () => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
    await createMainWindow(runtime)
    const win = lastWindowFake()!
    expect(win.setWindowButtonVisibility).toHaveBeenCalledWith(false)
  })

  it('returns macOS window buttons to the native fullscreen chrome and restores custom controls on exit', async () => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
    await createMainWindow(runtime)
    const win = lastWindowFake()!

    mocks.windowListeners['enter-full-screen']![0]!()
    expect(win.setWindowButtonVisibility).toHaveBeenLastCalledWith(true)

    mocks.windowListeners['leave-full-screen']![0]!()
    expect(win.setWindowButtonVisibility).toHaveBeenLastCalledWith(false)
  })

  it('routes custom macOS window controls through the main frame only', async () => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
    await createMainWindow(runtime)
    const win = lastWindowFake()!
    const handler = (channel: string) => mocks.webContents.ipc.handle.mock.calls.find(([name]) => name === channel)![1]
    const event = { senderFrame: { parent: null, url: `${runtime.origin}/` } }

    expect(handler(windowControlsChannels.getState)(event)).toEqual({
      focused: true,
      fullScreen: false,
      displays: [{ id: 1, label: 'Built-in Display', index: 1, current: true }],
    })

    handler(windowControlsChannels.minimize)(event)
    expect(win.minimize).toHaveBeenCalledTimes(1)

    handler(windowControlsChannels.tile)(event, 'left')
    expect(mocks.screen.getDisplayMatching).toHaveBeenCalledWith({ x: 100, y: 80, width: 1280, height: 800 })
    expect(win.setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 640, height: 800 })

    handler(windowControlsChannels.tile)(event, 'topLeft')
    expect(win.setBounds).toHaveBeenLastCalledWith({ x: 0, y: 0, width: 640, height: 400 })

    handler(windowControlsChannels.toggleFullScreen)(event)
    expect(win.setFullScreen).toHaveBeenCalledWith(true)

    handler(windowControlsChannels.tile)(event, 'right')
    expect(win.setBounds).toHaveBeenCalledTimes(2)
    expect(win.setFullScreen).toHaveBeenCalledOnce()

    expect(() => handler(windowControlsChannels.close)({
      senderFrame: { parent: null, url: 'https://example.com/' },
    })).toThrow()
    expect(win.close).not.toHaveBeenCalled()
  })

  it('moves to another display, preserving size and relative position when space allows', async () => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
    const external = { id: 2, label: 'External Display', workArea: { x: -1600, y: 60, width: 1600, height: 1000 } }
    const smaller = { id: 3, label: '', workArea: { x: 1280, y: -100, width: 700, height: 500 } }
    mocks.screen.getAllDisplays.mockReturnValue([mocks.primaryDisplay, external, smaller])
    mocks.screen.getDisplayMatching.mockImplementation(({ x }) => x < 0 ? external : x >= 1280 ? smaller : mocks.primaryDisplay)
    await createMainWindow(runtime)
    const win = lastWindowFake()!
    win.bounds = { x: 240, y: 100, width: 800, height: 600 }
    const event = { senderFrame: { parent: null, url: `${runtime.origin}/` } }
    const move = mocks.webContents.ipc.handle.mock.calls.find(([channel]) => channel === windowControlsChannels.moveToDisplay)![1]

    move(event, 2)
    expect(win.bounds).toEqual({ x: -1200, y: 260, width: 800, height: 600 })
    const movedState = expect.objectContaining({
      displays: [
        { id: 1, label: 'Built-in Display', index: 1, current: false },
        { id: 2, label: 'External Display', index: 2, current: true },
        { id: 3, label: '', index: 3, current: false },
      ],
    })
    expect(mocks.webContents.send).toHaveBeenLastCalledWith(windowControlsChannels.stateChanged, movedState)

    for (const id of [2, 99, '3']) move(event, id)
    expect(win.setBounds).toHaveBeenCalledOnce()
    expect(() => move({ senderFrame: { parent: {}, url: `${runtime.origin}/` } }, 3)).toThrow()

    move(event, 3)
    expect(win.bounds).toEqual({ x: 1280, y: -100, width: 700, height: 500 })

    win.fullScreen = true
    move(event, 1)
    expect(win.setBounds).toHaveBeenCalledTimes(2)
  })

  it('refreshes display choices when the window moves or displays change and unsubscribes on close', async () => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
    await createMainWindow(runtime)
    const external = { id: 2, label: 'External Display', workArea: { x: 1280, y: 0, width: 1600, height: 1000 } }
    const refresh = (event: string) => mocks.screen.on.mock.calls.find(([name]) => name === event)![1]()
    mocks.screen.getAllDisplays.mockReturnValue([mocks.primaryDisplay, external])
    refresh('display-added')
    expect(mocks.webContents.send).toHaveBeenLastCalledWith(windowControlsChannels.stateChanged, expect.objectContaining({
      displays: expect.arrayContaining([expect.objectContaining({ id: 2, current: false })]),
    }))

    mocks.screen.getDisplayMatching.mockReturnValue(external)
    mocks.windowListeners.move![0]!()
    expect(mocks.webContents.send).toHaveBeenLastCalledWith(windowControlsChannels.stateChanged, expect.objectContaining({
      displays: expect.arrayContaining([expect.objectContaining({ id: 2, current: true })]),
    }))

    refresh('display-metrics-changed')
    expect(mocks.webContents.send).toHaveBeenCalledTimes(3)
    mocks.screen.getDisplayMatching.mockReturnValue(mocks.primaryDisplay)
    mocks.screen.getAllDisplays.mockReturnValue([mocks.primaryDisplay])
    refresh('display-removed')
    expect(mocks.webContents.send).toHaveBeenLastCalledWith(windowControlsChannels.stateChanged, expect.objectContaining({
      displays: [expect.objectContaining({ id: 1, current: true })],
    }))

    const onClose = lastWindowFake()!.once.mock.calls.find(([name]) => name === 'closed')![1]
    onClose()
    for (const args of mocks.screen.on.mock.calls) expect(mocks.screen.off).toHaveBeenCalledWith(...args)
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
    expect(mocks.attachDesktopUpdates).toHaveBeenCalledWith(lastWindowFake(), runtime.origin)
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
