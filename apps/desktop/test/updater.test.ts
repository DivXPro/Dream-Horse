import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const listeners: Record<string, ((...args: unknown[]) => void)[]> = {}
  const autoUpdater = {
    autoDownload: false,
    autoInstallOnAppQuit: true,
    on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
      ;(listeners[event] ??= []).push(cb)
    }),
    checkForUpdates: vi.fn(() => Promise.resolve(null)),
    quitAndInstall: vi.fn(),
  }
  return {
    listeners,
    autoUpdater,
    app: {
      isPackaged: false,
    },
    dialog: {
      showMessageBox: vi.fn(() => Promise.resolve({ response: 0 })),
    },
    consoleError: vi.fn(),
  }
})

vi.mock('electron-updater', () => ({ autoUpdater: mocks.autoUpdater }))
vi.mock('electron', () => ({ app: mocks.app, dialog: mocks.dialog }))

import { startAutoUpdates } from '../src/updater.js'

let savedDisable: string | undefined

beforeEach(() => {
  vi.clearAllMocks()
  for (const key of Object.keys(mocks.listeners)) delete mocks.listeners[key]
  mocks.autoUpdater.autoDownload = false
  mocks.autoUpdater.autoInstallOnAppQuit = true
  mocks.app.isPackaged = false
  savedDisable = process.env.DREAMLOOM_DISABLE_AUTO_UPDATE
  delete process.env.DREAMLOOM_DISABLE_AUTO_UPDATE
  vi.spyOn(console, 'error').mockImplementation(mocks.consoleError)
})

afterEach(() => {
  if (savedDisable === undefined) delete process.env.DREAMLOOM_DISABLE_AUTO_UPDATE
  else process.env.DREAMLOOM_DISABLE_AUTO_UPDATE = savedDisable
})

describe('startAutoUpdates gating', () => {
  it('no-ops in dev mode: no listeners, no update check', () => {
    mocks.app.isPackaged = false
    startAutoUpdates(null)
    expect(mocks.autoUpdater.on).not.toHaveBeenCalled()
    expect(mocks.autoUpdater.checkForUpdates).not.toHaveBeenCalled()
  })

  it('no-ops when DREAMLOOM_DISABLE_AUTO_UPDATE=1: no listeners, no network check', () => {
    mocks.app.isPackaged = true
    process.env.DREAMLOOM_DISABLE_AUTO_UPDATE = '1'
    startAutoUpdates(null)
    expect(mocks.autoUpdater.on).not.toHaveBeenCalled()
    expect(mocks.autoUpdater.checkForUpdates).not.toHaveBeenCalled()
  })

  it('packaged mode configures updater and registers listeners', () => {
    mocks.app.isPackaged = true
    startAutoUpdates(null)
    expect(mocks.autoUpdater.autoDownload).toBe(true)
    expect(mocks.autoUpdater.autoInstallOnAppQuit).toBe(false)
    expect(mocks.autoUpdater.on).toHaveBeenCalledWith('update-available', expect.any(Function))
    expect(mocks.autoUpdater.on).toHaveBeenCalledWith('update-downloaded', expect.any(Function))
    expect(mocks.autoUpdater.on).toHaveBeenCalledWith('error', expect.any(Function))
    expect(mocks.autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1)
  })
})

describe('startAutoUpdates event handling', () => {
  beforeEach(() => {
    mocks.app.isPackaged = true
  })

  it('error event only logs and never throws', () => {
    startAutoUpdates(null)
    const handler = mocks.listeners['error']![0]!
    expect(() => handler(new Error('net down'))).not.toThrow()
    expect(mocks.consoleError).toHaveBeenCalled()
  })

  it('update-downloaded prompts; quitAndInstall only after user confirms', async () => {
    startAutoUpdates(null)
    const handler = mocks.listeners['update-downloaded']![0]!
    mocks.dialog.showMessageBox.mockResolvedValueOnce({ response: 1 }) // 稍后
    await handler({ version: '1.2.3' })
    expect(mocks.dialog.showMessageBox).toHaveBeenCalledTimes(1)
    expect(mocks.autoUpdater.quitAndInstall).not.toHaveBeenCalled()
  })

  it('quitAndInstall fires when user picks 立即重启安装', async () => {
    startAutoUpdates(null)
    const handler = mocks.listeners['update-downloaded']![0]!
    mocks.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 }) // 立即重启安装
    await handler({ version: '1.2.3' })
    expect(mocks.autoUpdater.quitAndInstall).toHaveBeenCalledTimes(1)
  })

  it('update-available only logs', () => {
    startAutoUpdates(null)
    const handler = mocks.listeners['update-available']![0]!
    expect(() => handler({ version: '1.2.3' })).not.toThrow()
  })
})
