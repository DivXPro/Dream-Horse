import type { MenuItemConstructorOptions } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { createSettingsMenuItem, installApplicationMenu } from '../src/application-menu.js'
import { appNavigationChannels } from '../src/app-navigation-protocol.js'

const { buildFromTemplate, check, installUpdate, setAboutPanelOptions, showMessageBox, state } = vi.hoisted(() => ({
  buildFromTemplate: vi.fn<(items: MenuItemConstructorOptions[]) => unknown>(),
  check: vi.fn(),
  installUpdate: vi.fn(),
  setAboutPanelOptions: vi.fn(),
  showMessageBox: vi.fn(),
  state: { locale: 'zh-CN', name: 'DreamHorse' },
}))
vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getLocale: () => state.locale,
    getName: () => state.name,
    getVersion: () => '0.2.1',
    setAboutPanelOptions,
  },
  dialog: { showMessageBox },
  Menu: { getApplicationMenu: () => null, buildFromTemplate, setApplicationMenu: vi.fn() },
}))
vi.mock('../src/camera-ipc.js', () => ({
  createCameraMenuItem: (copy: { title: string }) => ({ label: copy.title }),
}))
vi.mock('../src/hold-to-quit.js', () => ({ loadHoldToQuitHelper: vi.fn() }))
vi.mock('../src/updater.js', () => ({
  checkForUpdates: check,
  desktopUpdatesEnabled: () => true,
  startUpdate: installUpdate,
}))
afterEach(() => {
  vi.clearAllMocks()
  state.locale = 'zh-CN'
  state.name = 'DreamHorse'
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function topLevelMenuItems(): MenuItemConstructorOptions[] {
  return buildFromTemplate.mock.lastCall![0]
}

function submenuItems(role: NonNullable<MenuItemConstructorOptions['role']>): MenuItemConstructorOptions[] {
  const item = topLevelMenuItems().find((candidate) => candidate.role === role)
  return item?.submenu as MenuItemConstructorOptions[]
}

function labels(items: MenuItemConstructorOptions[]): string[] {
  return items.flatMap((item) => [
    ...(item.label ? [item.label] : []),
    ...(Array.isArray(item.submenu) ? labels(item.submenu) : []),
  ])
}

it.each(['win32', 'linux'])('binds Ctrl+Q to the native File > Quit command on %s', (platform) => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: platform } }))
  installApplicationMenu()
  const fileMenu = submenuItems('fileMenu')
  expect(fileMenu).toContainEqual({
    role: 'quit', label: '退出', accelerator: 'Ctrl+Q',
  })
  expect(fileMenu).toContainEqual(expect.objectContaining({
    id: 'settings', label: '设置…', accelerator: 'CmdOrCtrl+,',
  }))
})

it('keeps the Camera Studio menu and Help update entry on Linux', () => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'linux' } }))
  installApplicationMenu()

  expect(topLevelMenuItems()).toContainEqual(expect.objectContaining({ label: '摄影棚' }))
  expect(labels(submenuItems('fileMenu'))).toEqual(['设置…', '退出'])
  expect(labels(submenuItems('help'))).toEqual(['检查更新'])
})

it('localizes every native macOS menu label in Chinese', () => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
  installApplicationMenu()

  expect(labels(submenuItems('appMenu'))).toEqual([
    '关于梦马', '检查更新', '设置…', '服务', '隐藏梦马', '隐藏其他', '全部显示', '退出梦马 (⌘Q · 1s)',
  ])
  expect(topLevelMenuItems()).not.toContainEqual(expect.objectContaining({ role: 'fileMenu' }))
  expect(topLevelMenuItems()).toContainEqual(expect.objectContaining({ role: 'editMenu', label: '编辑' }))
  expect(topLevelMenuItems()).toContainEqual(expect.objectContaining({ role: 'viewMenu', label: '视图' }))
  expect(topLevelMenuItems()).toContainEqual(expect.objectContaining({ role: 'windowMenu', label: '窗口' }))
  expect(topLevelMenuItems()).not.toContainEqual(expect.objectContaining({ label: '摄影棚' }))
  expect(labels(submenuItems('editMenu'))).toEqual(expect.arrayContaining([
    '撤销', '重做', '剪切', '复制', '粘贴', '粘贴并匹配样式', '删除', '全选',
    '替换', '显示替换', '智能引号', '智能破折号', '文本替换', '语音', '开始朗读', '停止朗读',
  ]))
  expect(labels(submenuItems('viewMenu'))).toEqual([
    '重新加载', '强制重新加载', '开发者工具', '实际大小', '放大', '缩小', '切换全屏',
  ])
  expect(labels(submenuItems('windowMenu'))).toEqual(['最小化', '缩放', '全部置于顶层'])
})

it('keeps the native menu labels in English outside Chinese locales', () => {
  state.locale = 'en-US'
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
  installApplicationMenu()

  expect(labels(submenuItems('appMenu'))).toEqual([
    'About DreamHorse', 'Check for Updates', 'Settings…', 'Services', 'Hide DreamHorse', 'Hide Others',
    'Show All', 'Quit DreamHorse (⌘Q · 1s)',
  ])
  expect(topLevelMenuItems()).not.toContainEqual(expect.objectContaining({ role: 'fileMenu' }))
  expect(topLevelMenuItems()).not.toContainEqual(expect.objectContaining({ label: 'Camera Studio' }))
  expect(labels(submenuItems('editMenu'))).toEqual(expect.arrayContaining(['Undo', 'Redo', 'Paste and Match Style']))
  expect(labels(submenuItems('viewMenu'))).toEqual(expect.arrayContaining(['Reload', 'Zoom In', 'Toggle Full Screen']))
  expect(labels(submenuItems('windowMenu'))).toEqual(['Minimize', 'Zoom', 'Bring All to Front'])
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

it('reports a manual check failure and allows the File menu command to retry', async () => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'win32' } }))
  vi.stubEnv('DREAMLOOM_DISABLE_AUTO_UPDATE', undefined)
  check.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ status: 'current' })
  const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    installApplicationMenu()
    const updateItem = submenuItems('fileMenu').find((item) => item.id === 'check-for-updates')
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

it('places About and Check for Updates in File and removes the Camera Studio menu on Windows', () => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'win32' } }))
  installApplicationMenu()

  expect(setAboutPanelOptions).toHaveBeenCalledWith({
    applicationName: 'DreamHorse',
    applicationVersion: '0.2.1',
  })
  const fileMenu = submenuItems('fileMenu')
  expect(labels(fileMenu)).toEqual(['设置…', '检查更新', '关于梦马', '退出'])
  expect(fileMenu).toContainEqual({ role: 'about', label: '关于梦马' })
  expect(labels(topLevelMenuItems())).not.toContain('摄影棚')
  expect(submenuItems('help')).toBeUndefined()
})

it.each([0, 1])('starts the update only when the user confirms (%i)', async (response) => {
  vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }))
  check.mockResolvedValueOnce({ status: 'available', installer: { version: '0.2.4' } })
  showMessageBox.mockResolvedValueOnce({ response })
  installUpdate.mockResolvedValueOnce(undefined)
  installApplicationMenu()
  const update = submenuItems('appMenu').find(({ id }) => id === 'check-for-updates')!

  await update.click!({ enabled: true } as Electron.MenuItem, undefined, {} as Electron.KeyboardEvent)

  expect(showMessageBox).toHaveBeenCalledWith(expect.objectContaining({
    message: '发现新版本 0.2.4，是否立即更新？',
    buttons: ['立即更新', '稍后'],
    cancelId: 1,
  }))
  if (response === 0) expect(installUpdate).toHaveBeenCalledExactlyOnceWith('0.2.4')
  else expect(installUpdate).not.toHaveBeenCalled()
})
