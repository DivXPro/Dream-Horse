import type { MenuItemConstructorOptions } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { createSettingsMenuItem, installApplicationMenu } from '../src/application-menu.js'
import { appNavigationChannels } from '../src/app-navigation-protocol.js'

const { buildFromTemplate, check, showMessageBox } = vi.hoisted(() => ({
  buildFromTemplate: vi.fn<(items: MenuItemConstructorOptions[]) => unknown>(),
  check: vi.fn(),
  showMessageBox: vi.fn(),
}))
vi.mock('electron', () => ({
  app: { isPackaged: true, getLocale: () => 'zh-CN', getVersion: () => '0.2.1' },
  dialog: { showMessageBox },
  Menu: { getApplicationMenu: () => null, buildFromTemplate, setApplicationMenu: vi.fn() },
}))
vi.mock('../src/camera-ipc.js', () => ({ createCameraMenuItem: () => ({ label: 'Camera Studio' }) }))
vi.mock('../src/release-update.js', () => ({ checkForReleaseUpdate: check }))
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each(['win32', 'linux'])('binds Ctrl+Q to the native File > Quit command on %s', (platform) => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: platform } }))
  installApplicationMenu()
  const menu = buildFromTemplate.mock.lastCall![0]
  const fileMenu = menu.find((item) => item.role === 'fileMenu')?.submenu as MenuItemConstructorOptions[]
  expect(fileMenu).toContainEqual({
    role: 'quit', accelerator: 'Ctrl+Q',
  })
  expect(fileMenu).toContainEqual(expect.objectContaining({
    id: 'settings', label: '设置…', accelerator: 'CmdOrCtrl+,',
  }))
})

it('opens settings in the window that invoked the native menu', () => {
  const settings = createSettingsMenuItem()
  const send = vi.fn()
  settings!.click!(
    { enabled: true } as Electron.MenuItem,
    { webContents: { send } } as unknown as Electron.BaseWindow,
    {} as Electron.KeyboardEvent,
  )
  expect(send).toHaveBeenCalledWith(appNavigationChannels.openSettings)
})

it('reports a manual check failure and allows the Help menu command to retry', async () => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'win32' } }))
  vi.stubEnv('DREAMLOOM_DISABLE_AUTO_UPDATE', undefined)
  check.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ status: 'current' })
  const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    installApplicationMenu()
    const help = buildFromTemplate.mock.lastCall![0].find((item) => item.role === 'help')
    expect(Array.isArray(help?.submenu)).toBe(true)
    const items = help?.submenu as MenuItemConstructorOptions[]
    const updateItem = items.find((item) => item.label === '检查更新')
    expect(updateItem).toBeDefined()
    const menuItem = { enabled: true } as Electron.MenuItem
    const event = {} as Electron.KeyboardEvent

    await updateItem!.click!(menuItem, undefined, event)
    expect(showMessageBox).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'warning', message: '检查更新失败',
    }))
    expect(menuItem.enabled).toBe(true)
    await updateItem!.click!(menuItem, undefined, event)
    expect(showMessageBox).toHaveBeenLastCalledWith(expect.objectContaining({
      type: 'info', message: '已是最新版本', detail: expect.stringContaining('0.2.1'),
    }))
    expect(check).toHaveBeenCalledTimes(2)
  } finally {
    logError.mockRestore()
  }
})
