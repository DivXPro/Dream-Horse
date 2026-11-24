import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const handlers: Record<string, ((...args: unknown[]) => void)[]> = {}
  const win = {
    focus: vi.fn(),
    restore: vi.fn(),
    isDestroyed: vi.fn(() => false),
    isMinimized: vi.fn(() => false),
  }
  const embeddedRuntime = {
    origin: 'http://127.0.0.1:4999',
    token: 'embedded-token',
    close: vi.fn(() => Promise.resolve()),
  }
  return {
    handlers,
    win,
    embeddedRuntime,
    app: {
      requestSingleInstanceLock: vi.fn(() => true),
      quit: vi.fn(),
      exit: vi.fn(),
      setName: vi.fn(),
      getPath: vi.fn(() => '/mock/user-data'),
      getVersion: vi.fn(() => '0.0.0'),
      isPackaged: false,
      on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
        ;(handlers[event] ??= []).push(cb)
      }),
      whenReady: vi.fn(() => Promise.resolve()),
    },
    dialog: { showErrorBox: vi.fn() },
    createMainWindow: vi.fn((runtime: unknown) => {
      void runtime
      return Promise.resolve(win)
    }),
    startDesktopRuntime: vi.fn(() => Promise.resolve(embeddedRuntime)),
    resolveDesktopPaths: vi.fn(() => ({
      userDataDir: '/mock/user-data',
      resourcesDir: '/mock/resources',
      agentSkillsDir: '/mock/agent-skills',
      webDistDir: '/mock/web-dist',
    })),
    startAutoUpdates: vi.fn(),
  }
})

vi.mock('electron', () => ({
  app: mocks.app,
  dialog: mocks.dialog,
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}))
vi.mock('../src/window.js', () => ({ createMainWindow: mocks.createMainWindow }))
vi.mock('../src/runtime.js', () => ({ startDesktopRuntime: mocks.startDesktopRuntime }))
vi.mock('../src/paths.js', () => ({ resolveDesktopPaths: mocks.resolveDesktopPaths }))
vi.mock('../src/camera-ipc.js', () => ({ disposeCameraWindow: vi.fn(), installCameraMenu: vi.fn() }))
vi.mock('../src/updater.js', () => ({ startAutoUpdates: mocks.startAutoUpdates }))

import type { DesktopRuntime } from '../src/runtime.js'

let savedDevUrl: string | undefined

beforeEach(() => {
  vi.resetModules()
  for (const key of Object.keys(mocks.handlers)) delete mocks.handlers[key]
  vi.clearAllMocks()
  mocks.app.requestSingleInstanceLock.mockReturnValue(true)
  savedDevUrl = process.env.DREAMLOOM_WEB_DEV_URL
  delete process.env.DREAMLOOM_WEB_DEV_URL
})

afterEach(() => {
  if (savedDevUrl === undefined) delete process.env.DREAMLOOM_WEB_DEV_URL
  else process.env.DREAMLOOM_WEB_DEV_URL = savedDevUrl
})

async function importMain() {
  return import('../src/main.js')
}

describe('bootstrap single-instance semantics', () => {
  it('continues startup when the single-instance lock is held', async () => {
    const { bootstrap } = await importMain()
    await bootstrap()
    expect(mocks.app.quit).not.toHaveBeenCalled()
    expect(mocks.startDesktopRuntime).toHaveBeenCalledTimes(1)
    // 关于页/更新版本来自 Electron 的 app.getVersion(),随包内 package.json。
    expect(mocks.startDesktopRuntime).toHaveBeenCalledWith(
      expect.objectContaining({
        agentSkillsDir: '/mock/agent-skills',
        env: { APP_VERSION: '0.0.0', APP_RUNTIME: 'desktop' },
      }),
    )
    expect(mocks.createMainWindow).toHaveBeenCalledTimes(1)
    expect(mocks.resolveDesktopPaths).toHaveBeenCalledWith(mocks.app)
    expect(mocks.startAutoUpdates).toHaveBeenCalledTimes(1)
    expect(mocks.startAutoUpdates).toHaveBeenCalledWith(mocks.win)
  })

  it('sets the dev app name so data lands in the DreamLoom Dev folder', async () => {
    const { bootstrap } = await importMain()
    await bootstrap()
    expect(mocks.app.setName).toHaveBeenCalledWith('DreamLoom Dev')
  })

  it('keeps the production app name when packaged', async () => {
    mocks.app.isPackaged = true
    const { bootstrap } = await importMain()
    await bootstrap()
    expect(mocks.app.setName).not.toHaveBeenCalled()
    mocks.app.isPackaged = false
  })

  it('quits immediately when the single-instance lock is denied', async () => {
    mocks.app.requestSingleInstanceLock.mockReturnValue(false)
    const { bootstrap } = await importMain()
    await bootstrap()
    expect(mocks.app.quit).toHaveBeenCalledTimes(1)
    expect(mocks.startDesktopRuntime).not.toHaveBeenCalled()
    expect(mocks.createMainWindow).not.toHaveBeenCalled()
  })

  it('focuses the existing window on second-instance', async () => {
    const { bootstrap } = await importMain()
    await bootstrap()
    const handlers = mocks.handlers['second-instance']
    expect(handlers).toHaveLength(1)
    handlers![0]!()
    expect(mocks.win.isMinimized).toHaveBeenCalled()
    expect(mocks.win.focus).toHaveBeenCalledTimes(1)
  })
})

describe('bootstrap shutdown semantics', () => {
  it('closes the runtime exactly once across double before-quit', async () => {
    const { bootstrap } = await importMain()
    await bootstrap()
    const runtime = mocks.createMainWindow.mock.calls[0]![0] as DesktopRuntime & {
      close: ReturnType<typeof vi.fn>
    }
    const handlers = mocks.handlers['before-quit']
    expect(handlers).toHaveLength(1)

    const firstEvent = { preventDefault: vi.fn() }
    handlers![0]!(firstEvent)
    handlers![0]!({ preventDefault: vi.fn() })
    expect(firstEvent.preventDefault).toHaveBeenCalledTimes(1)
    await new Promise((resolve) => setImmediate(resolve))
    expect(runtime.close).toHaveBeenCalledTimes(1)
    expect(mocks.app.exit).toHaveBeenCalledTimes(1)
    expect(mocks.app.exit).toHaveBeenCalledWith(0)
  })

  it('shows an error box and exits 1 when startup fails', async () => {
    mocks.startDesktopRuntime.mockRejectedValueOnce(new Error('db locked'))
    const { bootstrap } = await importMain()
    await bootstrap()
    expect(mocks.dialog.showErrorBox).toHaveBeenCalledTimes(1)
    expect(mocks.app.exit).toHaveBeenCalledWith(1)
    expect(mocks.createMainWindow).not.toHaveBeenCalled()
  })
})

describe('DREAMLOOM_WEB_DEV_URL handling', () => {
  it('loads the dev URL without starting the embedded runtime when valid', async () => {
    process.env.DREAMLOOM_WEB_DEV_URL = 'http://127.0.0.1:5173/'
    const { bootstrap } = await importMain()
    await bootstrap()
    expect(mocks.startDesktopRuntime).not.toHaveBeenCalled()
    expect(mocks.resolveDesktopPaths).not.toHaveBeenCalled()
    expect(mocks.createMainWindow).toHaveBeenCalledTimes(1)
    const runtime = mocks.createMainWindow.mock.calls[0]![0] as DesktopRuntime
    expect(runtime.origin).toBe('http://127.0.0.1:5173')
    expect(runtime.token).toBe('')
  })

  it.each(['not-a-url', 'ftp://127.0.0.1:5173', 'file:///etc/passwd', ''])(
    'falls back to the embedded runtime for invalid DREAMLOOM_WEB_DEV_URL=%j',
    async (value) => {
      process.env.DREAMLOOM_WEB_DEV_URL = value
      const { bootstrap } = await importMain()
      await bootstrap()
      expect(mocks.startDesktopRuntime).toHaveBeenCalledTimes(1)
      expect(mocks.createMainWindow).toHaveBeenCalledTimes(1)
      const runtime = mocks.createMainWindow.mock.calls[0]![0] as DesktopRuntime
      expect(runtime.origin).toBe(mocks.embeddedRuntime.origin)
    },
  )
})
