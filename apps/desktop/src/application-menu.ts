import { join } from 'node:path'
import { app, Menu, MenuItem, type MenuItemConstructorOptions } from 'electron'
import { createCameraMenuItem } from './camera-ipc.js'

function macAppMenu(): MenuItemConstructorOptions {
  const directory = app.isPackaged ? join(process.resourcesPath, 'native') : join(app.getAppPath(), 'dist')
  require(join(directory, 'hold-to-quit.node'))
  return {
    role: 'appMenu',
    submenu: [
      { role: 'about' }, { type: 'separator' }, { role: 'services' }, { type: 'separator' },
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
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [macAppMenu()] : []),
    isMac ? { role: 'fileMenu' } : { role: 'fileMenu', submenu: [{ role: 'quit', accelerator: 'Ctrl+Q' }] },
    { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
    ...(help ? [{ role: 'help' as const, submenu: help }] : []),
    createCameraMenuItem(),
  ]))
}
