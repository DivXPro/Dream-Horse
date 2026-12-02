import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { DesktopUpdateState } from '../src/update-protocol.js'

const mocks = vi.hoisted(() => ({
  app: { isPackaged: true, getVersion: () => '0.2.1', getPath: () => '/tmp', quit: vi.fn() },
  check: vi.fn(),
  download: vi.fn(),
  prepare: vi.fn(),
  install: vi.fn(),
  discard: vi.fn(),
}))

vi.mock('electron', () => ({ app: mocks.app }))
vi.mock('../src/install-update.js', () => ({ prepareUpdateInstallation: mocks.prepare }))
vi.mock('../src/release-update.js', () => ({
  checkForReleaseUpdate: mocks.check,
  downloadReleaseInstaller: mocks.download,
}))

const origin = 'http://127.0.0.1:7412'
const candidate = {
  version: '0.2.2',
  name: 'DreamHorse-0.2.2-mac-arm64.zip',
  url: 'https://github.com/DivXPro/Dream-Horse/releases/download/v0.2.2/DreamHorse-0.2.2-mac-arm64.zip',
  size: 1024,
  sha256: 'a'.repeat(64),
}

function mockWindow() {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const webContents = {
    ipc: {
      handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
        handlers.set(channel, handler)
      },
    },
    send: vi.fn(),
    isDestroyed: () => false,
  }
  const event = { sender: webContents, senderFrame: { parent: null, url: `${origin}/` } }
  return {
    window: { webContents, once: vi.fn() } as unknown as BrowserWindow,
    send: webContents.send,
    invoke: (channel: string, url = event.senderFrame.url) => handlers.get(channel)!({
      ...event, senderFrame: { ...event.senderFrame, url },
    }, candidate.version),
    handlers,
  }
}

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.stubEnv('DREAMLOOM_DISABLE_AUTO_UPDATE', undefined)
  mocks.app.isPackaged = true
  mocks.check.mockResolvedValue({ status: 'available', installer: candidate })
  mocks.prepare.mockResolvedValue({ install: mocks.install, discard: mocks.discard })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

test.each(['development', 'disabled'])('skips release checks when %s', async (mode) => {
  mocks.app.isPackaged = mode !== 'development'
  if (mode === 'disabled') vi.stubEnv('DREAMLOOM_DISABLE_AUTO_UPDATE', '1')
  const { attachDesktopUpdates, startAutomaticUpdateChecks } = await import('../src/updater.js')
  const { window, handlers, invoke } = mockWindow()
  attachDesktopUpdates(window, origin)
  const stop = startAutomaticUpdateChecks()
  expect([...handlers.keys()]).toEqual(['desktop-update:get-state'])
  expect(invoke('desktop-update:get-state')).toEqual({ status: 'idle' })
  expect(mocks.check).not.toHaveBeenCalled()
  stop()
})

test('shares a pending startup check and can discover a release on the next manual check', async () => {
  const { attachDesktopUpdates, checkForUpdates, startAutomaticUpdateChecks } = await import('../src/updater.js')
  mocks.check.mockResolvedValueOnce({ status: 'current' })
  const { window, invoke } = mockWindow()
  attachDesktopUpdates(window, origin)
  const stop = startAutomaticUpdateChecks()
  await expect(checkForUpdates()).resolves.toEqual({ status: 'current' })
  expect(mocks.check).toHaveBeenCalledTimes(1)
  expect(invoke('desktop-update:get-state')).toEqual({ status: 'idle' })

  await expect(checkForUpdates()).resolves.toMatchObject({ status: 'available' })
  expect(mocks.check).toHaveBeenCalledTimes(2)
  expect(invoke('desktop-update:get-state')).toEqual({ status: 'available', version: '0.2.2' })
  stop()
})

test('checks once at startup and then every hour', async () => {
  vi.useFakeTimers()
  const { startAutomaticUpdateChecks } = await import('../src/updater.js')
  const stop = startAutomaticUpdateChecks()
  const duplicateStop = startAutomaticUpdateChecks()
  expect(mocks.check).toHaveBeenCalledTimes(1)

  await vi.advanceTimersByTimeAsync(59 * 60 * 1000)
  expect(mocks.check).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(60 * 1000)
  expect(mocks.check).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
  expect(mocks.check).toHaveBeenCalledTimes(3)

  duplicateStop()
  stop()
  await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
  expect(mocks.check).toHaveBeenCalledTimes(3)
})

test('keeps update state across windows and stages one install on click', async () => {
  const { attachDesktopUpdates, checkForUpdates, installPendingUpdate, startAutomaticUpdateChecks } = await import('../src/updater.js')
  let reportProgress: (percent: number) => void = () => {}
  let finishDownload: (path: string) => void = () => {}
  mocks.download.mockImplementation((_release: unknown, _temp: string, progress: (percent: number) => void) => {
    reportProgress = progress
    return new Promise((resolve) => { finishDownload = resolve })
  })
  const first = mockWindow()
  attachDesktopUpdates(first.window, origin)
  const stop = startAutomaticUpdateChecks()
  await checkForUpdates()
  expect(first.invoke('desktop-update:get-state')).toEqual({
    status: 'available', version: '0.2.2',
  })
  expect(mocks.download).not.toHaveBeenCalled()
  expect(() => first.invoke('desktop-update:start', 'https://example.org')).toThrow()

  const download = first.invoke('desktop-update:start')
  await first.invoke('desktop-update:start')
  expect(mocks.download).toHaveBeenCalledTimes(1)
  reportProgress(42)
  expect(first.send).toHaveBeenLastCalledWith('desktop-update:state', {
    status: 'downloading', version: '0.2.2', percent: 42,
  } satisfies DesktopUpdateState)
  const reopened = mockWindow()
  attachDesktopUpdates(reopened.window, origin)
  expect(reopened.invoke('desktop-update:get-state')).toMatchObject({ status: 'downloading', percent: 42 })
  expect(mocks.check).toHaveBeenCalledTimes(1)

  await checkForUpdates()
  expect(mocks.check).toHaveBeenCalledTimes(2)
  expect(reopened.invoke('desktop-update:get-state')).toMatchObject({ status: 'downloading', percent: 42 })

  finishDownload('/tmp/DreamHorse.zip')
  await download
  await checkForUpdates()
  expect(reopened.invoke('desktop-update:get-state')).toEqual({ status: 'installing', version: '0.2.2' })
  expect(mocks.prepare).toHaveBeenCalledWith('/tmp/DreamHorse.zip', candidate)
  expect(mocks.app.quit).toHaveBeenCalledOnce()
  expect(mocks.install).not.toHaveBeenCalled()
  await installPendingUpdate()
  expect(mocks.install).toHaveBeenCalledOnce()
  stop()
})

test('restores the update button after a failed download or cancelled quit', async () => {
  const { attachDesktopUpdates, cancelPendingUpdate, checkForUpdates, startAutomaticUpdateChecks } = await import('../src/updater.js')
  mocks.download.mockRejectedValueOnce(new Error('connection lost')).mockResolvedValueOnce('/tmp/DreamHorse.exe')
  const { window, invoke } = mockWindow()
  attachDesktopUpdates(window, origin)
  const stop = startAutomaticUpdateChecks()
  await checkForUpdates()
  expect(invoke('desktop-update:get-state')).toMatchObject({ status: 'available' })
  await expect(invoke('desktop-update:start')).rejects.toThrow()
  expect(invoke('desktop-update:get-state')).toMatchObject({ status: 'available' })
  await invoke('desktop-update:start')
  expect(invoke('desktop-update:get-state')).toMatchObject({ status: 'installing' })
  await expect(cancelPendingUpdate()).resolves.toBe(true)
  expect(mocks.discard).toHaveBeenCalledOnce()
  expect(invoke('desktop-update:get-state')).toMatchObject({ status: 'available' })
  stop()
})
