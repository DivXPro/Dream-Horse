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
      getAppPath: vi.fn(() => '/mock/desktop'),
      getVersion: vi.fn(() => '0.0.0'),
      isPackaged: false,
      on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
        ;(handlers[event] ??= []).push(cb)
      }),
      whenReady: vi.fn(() => Promise.resolve()),
    },
    dialog: { showErrorBox: vi.fn() },
    forkAgent: vi.fn(),
    createStartupWindow: vi.fn(async () => win),
    createMainWindow: vi.fn((runtime: unknown) => {
      void runtime
      return Promise.resolve(win)
    }),
    startDesktopRuntime: vi.fn((_options: StartDesktopRuntimeOptions) => Promise.resolve(embeddedRuntime)),
    resolveDesktopPaths: vi.fn(() => ({
      userDataDir: '/mock/user-data',
      resourcesDir: '/mock/resources',
      agentSkillsDir: '/mock/agent-skills',
      webDistDir: '/mock/web-dist',
    })),
    disposeCameraWindow: vi.fn<() => Promise<void> | undefined>(),
    installPendingUpdate: vi.fn(() => Promise.resolve(false)),
    cancelPendingUpdate: vi.fn(() => Promise.resolve(false)),
    startAutomaticUpdateChecks: vi.fn(),
  }
})

vi.mock('electron', () => ({
  app: mocks.app,
  dialog: mocks.dialog,
  utilityProcess: { fork: mocks.forkAgent },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}))
vi.mock('../src/window.js', () => ({ createMainWindow: mocks.createMainWindow, createStartupWindow: mocks.createStartupWindow }))
vi.mock('../src/runtime.js', () => ({ startDesktopRuntime: mocks.startDesktopRuntime }))
vi.mock('../src/paths.js', () => ({ resolveDesktopPaths: mocks.resolveDesktopPaths }))
vi.mock('../src/application-menu.js', () => ({ installApplicationMenu: vi.fn() }))
vi.mock('../src/camera-ipc.js', () => ({ disposeCameraWindow: mocks.disposeCameraWindow }))
vi.mock('../src/updater.js', () => ({
  installPendingUpdate: mocks.installPendingUpdate,
  cancelPendingUpdate: mocks.cancelPendingUpdate,
  startAutomaticUpdateChecks: mocks.startAutomaticUpdateChecks,
}))

import type { DesktopRuntime, StartDesktopRuntimeOptions } from '../src/runtime.js'

let savedDevUrl: string | undefined

beforeEach(() => {
  vi.resetModules()
  for (const key of Object.keys(mocks.handlers)) delete mocks.handlers[key]
  vi.clearAllMocks()
  mocks.app.requestSingleInstanceLock.mockReturnValue(true)
  savedDevUrl = process.env.DREAMLOOM_WEB_DEV_URL
  delete process.env.DREAMLOOM_WEB_DEV_URL
  vi.stubEnv('DREAMLOOM_DESKTOP_AGENT_MODE', undefined)
})

afterEach(() => {
  vi.unstubAllEnvs()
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
    expect(mocks.startDesktopRuntime.mock.calls[0]?.[0]).not.toHaveProperty('forkAgent')
    // 关于页/更新版本来自 Electron 的 app.getVersion(),随包内 package.json。
    expect(mocks.startDesktopRuntime).toHaveBeenCalledWith(
      expect.objectContaining({
        agentSkillsDir: '/mock/agent-skills',
        env: { APP_VERSION: '0.0.0', APP_RUNTIME: 'desktop' },
      }),
    )
    expect(mocks.createStartupWindow).toHaveBeenCalledBefore(mocks.startDesktopRuntime)
    expect(mocks.createMainWindow).toHaveBeenCalledWith(mocks.embeddedRuntime, mocks.win)
    expect(mocks.startAutomaticUpdateChecks).toHaveBeenCalledOnce()
    expect(mocks.startAutomaticUpdateChecks.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.createStartupWindow.mock.invocationCallOrder[0]!,
    )
    expect(mocks.resolveDesktopPaths).toHaveBeenCalledWith(mocks.app)
  })

  it('opts into an Electron utility process when requested', async () => {
    vi.stubEnv('DREAMLOOM_DESKTOP_AGENT_MODE', 'subprocess')
    const { bootstrap } = await importMain()
    await bootstrap()
    const options = mocks.startDesktopRuntime.mock.calls[0]?.[0]
    expect(options).toHaveProperty('forkAgent', expect.any(Function))
    options?.forkAgent?.({ OCR_AUTO_INSTALL: '0' })
    expect(mocks.forkAgent).toHaveBeenCalledWith(
      expect.stringMatching(/[/\\]dist[/\\]agent-worker\.cjs$/),
      [],
      { env: { OCR_AUTO_INSTALL: '0' }, serviceName: 'DreamHorse Agent' },
    )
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
  it('drains the runtime only after Electron closes the windows and their live connections', async () => {
    const { bootstrap } = await importMain()
    await bootstrap()
    const runtime = mocks.createMainWindow.mock.calls[0]![0] as DesktopRuntime & {
      close: ReturnType<typeof vi.fn>
    }
    const request = { preventDefault: vi.fn() }
    mocks.handlers['before-quit']![0]!(request)
    expect(request.preventDefault).not.toHaveBeenCalled()
    expect(runtime.close).not.toHaveBeenCalled()

    const handlers = mocks.handlers['will-quit']
    expect(handlers).toHaveLength(1)
    const firstEvent = { preventDefault: vi.fn() }
    handlers![0]!(firstEvent)
    handlers![0]!({ preventDefault: vi.fn() })
    expect(firstEvent.preventDefault).toHaveBeenCalledTimes(1)
    await new Promise((resolve) => setImmediate(resolve))
    expect(runtime.close).toHaveBeenCalledTimes(1)
    expect(mocks.installPendingUpdate).toHaveBeenCalledTimes(1)
    expect(runtime.close.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.installPendingUpdate.mock.invocationCallOrder[0]!,
    )
    expect(mocks.app.exit).toHaveBeenCalledTimes(1)
    expect(mocks.app.exit).toHaveBeenCalledWith(0)
  })

  it('keeps the window open after a failed scene save and resumes quit on a successful retry', async () => {
    const { bootstrap } = await importMain()
    await bootstrap()
    const quit = mocks.handlers['before-quit']![0]!
    const event = { preventDefault: vi.fn() }
    mocks.disposeCameraWindow.mockRejectedValueOnce(new Error('save failed'))
    quit(event)
    await new Promise((resolve) => setImmediate(resolve))
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(mocks.app.quit).not.toHaveBeenCalled()
    expect(mocks.embeddedRuntime.close).not.toHaveBeenCalled()
    expect(mocks.cancelPendingUpdate).toHaveBeenCalledOnce()

    mocks.disposeCameraWindow.mockResolvedValueOnce(undefined)
    quit(event)
    quit(event)
    await new Promise((resolve) => setImmediate(resolve))
    expect(event.preventDefault).toHaveBeenCalledTimes(3)
    expect(mocks.disposeCameraWindow).toHaveBeenCalledTimes(2)
    expect(mocks.app.quit).toHaveBeenCalledOnce()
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
