import { join } from 'node:path'
import { app, BrowserWindow, dialog, Menu, MenuItem, type MenuItemConstructorOptions, type MessageBoxOptions } from 'electron'
import { createCameraMenuItem } from './camera-ipc.js'
import { appNavigationChannels } from './app-navigation-protocol.js'
import { checkForUpdates, desktopUpdatesEnabled } from './updater.js'

export function createSettingsMenuItem(): MenuItemConstructorOptions {
  return {
    id: 'settings',
    label: app.getLocale().split('-')[0] === 'zh' ? '设置…' : 'Settings…',
    accelerator: 'CmdOrCtrl+,',
    click(_item, win) {
      const target = win && 'webContents' in win ? win as BrowserWindow : BrowserWindow.getFocusedWindow()
      target?.webContents.send(appNavigationChannels.openSettings)
    },
  }
}

function updateMenuItem(): MenuItemConstructorOptions {
  const copy = app.getLocale().split('-')[0] === 'zh'
    ? {
        label: '检查更新',
        available: '发现新版本',
        availableDetail: '更新入口位于左侧菜单的用户头像上方。',
        current: '已是最新版本',
        currentVersion: '当前版本',
        unavailable: '暂无适用于当前平台的更新安装包',
        failed: '检查更新失败',
        failedDetail: '请检查网络连接，或稍后从菜单重试。',
      }
    : {
        label: 'Check for Updates',
        available: 'Update available',
        availableDetail: 'The update button is above your avatar in the sidebar.',
        current: 'You’re up to date',
        currentVersion: 'Current version',
        unavailable: 'No update installer is available for this platform',
        failed: 'Could not check for updates',
        failedDetail: 'Check your internet connection or try again later from this menu.',
      }
  return {
    id: 'check-for-updates',
    label: copy.label,
    enabled: desktopUpdatesEnabled(),
    async click(item, win) {
      if (!item.enabled) return
      item.enabled = false
      try {
        const result = await checkForUpdates().catch((error: unknown) => {
          console.error('[updater] Release check failed:', error)
          return { status: 'failed' } as const
        })
        const options: MessageBoxOptions = {
          type: result.status === 'failed' ? 'warning' : 'info',
          title: copy.label,
          message: copy[result.status],
        }
        if (result.status === 'available') {
          options.message += ` ${result.installer.version}`
          options.detail = copy.availableDetail
        }
        if (result.status === 'current') options.detail = `${copy.currentVersion} ${app.getVersion()}`
        if (result.status === 'failed') options.detail = copy.failedDetail
        if (win && !win.isDestroyed()) await dialog.showMessageBox(win, options)
        else await dialog.showMessageBox(options)
      } catch (error) {
        console.error('[updater] Could not show update check result:', error)
      } finally {
        item.enabled = desktopUpdatesEnabled()
      }
    },
  }
}

function macAppMenu(checkUpdate: MenuItemConstructorOptions, settings: MenuItemConstructorOptions): MenuItemConstructorOptions {
  const directory = app.isPackaged ? join(process.resourcesPath, 'native') : join(app.getAppPath(), 'dist')
  require(join(directory, 'hold-to-quit.node'))
  return {
    role: 'appMenu',
    submenu: [
      { role: 'about' }, checkUpdate, { type: 'separator' }, settings, { type: 'separator' },
      { role: 'services' }, { type: 'separator' },
      { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' },
      { label: `${new MenuItem({ role: 'quit' }).label} (⌘Q · 1s)`, click: () => app.quit() },
    ],
  }
}

export function installApplicationMenu() {
  const existing = Menu.getApplicationMenu()
  if (existing?.getMenuItemById('camera-studio')) return
  const help = existing?.items.find((item) => item.role === 'help')?.submenu
  const isMac = process.platform === 'darwin'
  const checkUpdate = updateMenuItem()
  const settings = createSettingsMenuItem()
  let helpMenu: Menu | MenuItemConstructorOptions[] | undefined = help
  if (!isMac) helpMenu = help ? Menu.buildFromTemplate([...help.items, checkUpdate]) : [checkUpdate]
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [macAppMenu(checkUpdate, settings)] : []),
    isMac
      ? { role: 'fileMenu' }
      : { role: 'fileMenu', submenu: [settings, { type: 'separator' }, { role: 'quit', accelerator: 'Ctrl+Q' }] },
    { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
    ...(helpMenu ? [{ role: 'help' as const, submenu: helpMenu }] : []),
    createCameraMenuItem(),
  ]))
}
