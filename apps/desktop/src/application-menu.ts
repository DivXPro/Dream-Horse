import { join } from 'node:path'
import { app, BrowserWindow, dialog, Menu, Tray, type MenuItemConstructorOptions, type MessageBoxOptions } from 'electron'
import { createCameraMenuItem, type CameraMenuItemCopy } from './camera-ipc.js'
import { appNavigationChannels } from './app-navigation-protocol.js'
import { loadHoldToQuitHelper } from './hold-to-quit.js'
import { checkForUpdates, desktopUpdatesEnabled, startUpdate } from './updater.js'

type MenuCopy = {
  file: string
  edit: string
  view: string
  window: string
  help: string
  show: string
  about: string
  settings: string
  services: string
  hide: string
  hideOthers: string
  showAll: string
  quit: string
  quitWithShortcut: string
  closeWindow: string
  close: string
  undo: string
  redo: string
  cut: string
  copy: string
  paste: string
  pasteAndMatchStyle: string
  delete: string
  selectAll: string
  substitutions: string
  showSubstitutions: string
  smartQuotes: string
  smartDashes: string
  textReplacement: string
  speech: string
  startSpeaking: string
  stopSpeaking: string
  reload: string
  forceReload: string
  toggleDevTools: string
  actualSize: string
  zoomIn: string
  zoomOut: string
  toggleFullScreen: string
  minimize: string
  zoom: string
  bringAllToFront: string
  checkForUpdates: string
  updateAvailable: string
  updateNow: string
  updateLater: string
  upToDate: string
  currentVersion: string
  updateUnavailable: string
  updateFailed: string
  updateFailedDetail: string
  cameraStudio: CameraMenuItemCopy
}

function menuCopy(): MenuCopy {
  const chinese = app.getLocale().split(/[-_]/)[0]?.toLowerCase() === 'zh'
  if (chinese) {
    const appName = '梦马'
    return {
      file: '文件',
      edit: '编辑',
      view: '视图',
      window: '窗口',
      help: '帮助',
      show: `显示${appName}`,
      about: `关于${appName}`,
      settings: '设置…',
      services: '服务',
      hide: `隐藏${appName}`,
      hideOthers: '隐藏其他',
      showAll: '全部显示',
      quit: '退出',
      quitWithShortcut: `退出${appName} (⌘Q · 1s)`,
      closeWindow: '关闭窗口',
      close: '关闭',
      undo: '撤销',
      redo: '重做',
      cut: '剪切',
      copy: '复制',
      paste: '粘贴',
      pasteAndMatchStyle: '粘贴并匹配样式',
      delete: '删除',
      selectAll: '全选',
      substitutions: '替换',
      showSubstitutions: '显示替换',
      smartQuotes: '智能引号',
      smartDashes: '智能破折号',
      textReplacement: '文本替换',
      speech: '语音',
      startSpeaking: '开始朗读',
      stopSpeaking: '停止朗读',
      reload: '重新加载',
      forceReload: '强制重新加载',
      toggleDevTools: '开发者工具',
      actualSize: '实际大小',
      zoomIn: '放大',
      zoomOut: '缩小',
      toggleFullScreen: '切换全屏',
      minimize: '最小化',
      zoom: '缩放',
      bringAllToFront: '全部置于顶层',
      checkForUpdates: '检查更新',
      updateAvailable: '发现新版本',
      updateNow: '立即更新',
      updateLater: '稍后',
      upToDate: '已是最新版本',
      currentVersion: '当前版本',
      updateUnavailable: '暂无适用于当前平台的更新安装包',
      updateFailed: '检查更新失败',
      updateFailedDetail: '请检查网络连接，或稍后从菜单重试。',
      cameraStudio: {
        title: '摄影棚',
        closeScene: '关闭场景',
        exportImage: '导出图片…',
        exportVideo: '导出视频…',
      },
    }
  }

  const appName = app.getName()
  return {
    file: 'File',
    edit: 'Edit',
    view: 'View',
    window: 'Window',
    help: 'Help',
    show: `Show ${appName}`,
    about: `About ${appName}`,
    settings: 'Settings…',
    services: 'Services',
    hide: `Hide ${appName}`,
    hideOthers: 'Hide Others',
    showAll: 'Show All',
    quit: process.platform === 'win32' ? 'Exit' : 'Quit',
    quitWithShortcut: `Quit ${appName} (⌘Q · 1s)`,
    closeWindow: 'Close Window',
    close: 'Close',
    undo: 'Undo',
    redo: 'Redo',
    cut: 'Cut',
    copy: 'Copy',
    paste: 'Paste',
    pasteAndMatchStyle: 'Paste and Match Style',
    delete: 'Delete',
    selectAll: 'Select All',
    substitutions: 'Substitutions',
    showSubstitutions: 'Show Substitutions',
    smartQuotes: 'Smart Quotes',
    smartDashes: 'Smart Dashes',
    textReplacement: 'Text Replacement',
    speech: 'Speech',
    startSpeaking: 'Start Speaking',
    stopSpeaking: 'Stop Speaking',
    reload: 'Reload',
    forceReload: 'Force Reload',
    toggleDevTools: 'Toggle Developer Tools',
    actualSize: 'Actual Size',
    zoomIn: 'Zoom In',
    zoomOut: 'Zoom Out',
    toggleFullScreen: 'Toggle Full Screen',
    minimize: 'Minimize',
    zoom: 'Zoom',
    bringAllToFront: 'Bring All to Front',
    checkForUpdates: 'Check for Updates',
    updateAvailable: 'Update available',
    updateNow: 'Update Now',
    updateLater: 'Later',
    upToDate: 'You’re up to date',
    currentVersion: 'Current version',
    updateUnavailable: 'No update installer is available for this platform',
    updateFailed: 'Could not check for updates',
    updateFailedDetail: 'Check your internet connection or try again later from this menu.',
    cameraStudio: {
      title: 'Camera Studio',
      closeScene: 'Close Scene',
      exportImage: 'Export Image…',
      exportVideo: 'Export Video…',
    },
  }
}

export function createSettingsMenuItem(copy = menuCopy()): MenuItemConstructorOptions {
  return {
    id: 'settings',
    label: copy.settings,
    accelerator: 'CmdOrCtrl+,',
    click(_item, win) {
      const target = win && 'webContents' in win ? win as BrowserWindow : BrowserWindow.getFocusedWindow()
      target?.webContents.send(appNavigationChannels.openSettings)
    },
  }
}

function updateMenuItem(copy: MenuCopy): MenuItemConstructorOptions {
  const chinese = app.getLocale().split(/[-_]/)[0]?.toLowerCase() === 'zh'
  return {
    id: 'check-for-updates',
    label: copy.checkForUpdates,
    enabled: desktopUpdatesEnabled(),
    async click(item, win) {
      if (!item.enabled) return
      item.enabled = false
      try {
        const result = await checkForUpdates().catch((error: unknown) => {
          console.error('[updater] Release check failed:', error)
          return { status: 'failed' } as const
        })
        if (result.status === 'available') {
          const prompt: MessageBoxOptions = {
            type: 'info',
            title: copy.checkForUpdates,
            message: chinese
              ? `${copy.updateAvailable} ${result.installer.version}，是否立即更新？`
              : `${copy.updateAvailable} ${result.installer.version}. Install it now?`,
            buttons: [copy.updateNow, copy.updateLater],
            defaultId: 0,
            cancelId: 1,
            noLink: true,
          }
          const { response } = win && !win.isDestroyed()
            ? await dialog.showMessageBox(win, prompt)
            : await dialog.showMessageBox(prompt)
          if (response !== 0) return
          try {
            await startUpdate(result.installer.version)
          } catch (error) {
            console.error('[updater] Could not start update:', error)
            const failure: MessageBoxOptions = {
              type: 'warning',
              title: copy.checkForUpdates,
              message: copy.updateFailed,
              detail: copy.updateFailedDetail,
            }
            if (win && !win.isDestroyed()) await dialog.showMessageBox(win, failure)
            else await dialog.showMessageBox(failure)
          }
          return
        }
        const options: MessageBoxOptions = {
          type: result.status === 'failed' ? 'warning' : 'info',
          title: copy.checkForUpdates,
          message: {
            current: copy.upToDate,
            unavailable: copy.updateUnavailable,
            failed: copy.updateFailed,
          }[result.status],
        }
        if (result.status === 'current') options.detail = `${copy.currentVersion} ${app.getVersion()}`
        if (result.status === 'failed') options.detail = copy.updateFailedDetail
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

function macAppMenu(
  copy: MenuCopy,
  checkUpdate: MenuItemConstructorOptions,
  settings: MenuItemConstructorOptions,
): MenuItemConstructorOptions {
  return {
    role: 'appMenu',
    submenu: [
      { role: 'about', label: copy.about }, checkUpdate, { type: 'separator' },
      settings, { type: 'separator' },
      { role: 'services', label: copy.services }, { type: 'separator' },
      { role: 'hide', label: copy.hide },
      { role: 'hideOthers', label: copy.hideOthers },
      { role: 'unhide', label: copy.showAll },
      { type: 'separator' },
      { label: copy.quitWithShortcut, click: () => app.quit() },
    ],
  }
}

function editMenu(copy: MenuCopy, isMac: boolean): MenuItemConstructorOptions {
  const submenu: MenuItemConstructorOptions[] = [
    { role: 'undo', label: copy.undo },
    { role: 'redo', label: copy.redo },
    { type: 'separator' },
    { role: 'cut', label: copy.cut },
    { role: 'copy', label: copy.copy },
    { role: 'paste', label: copy.paste },
  ]
  if (isMac) {
    submenu.push(
      { role: 'pasteAndMatchStyle', label: copy.pasteAndMatchStyle },
      { role: 'delete', label: copy.delete },
      { role: 'selectAll', label: copy.selectAll },
      { type: 'separator' },
      {
        label: copy.substitutions,
        submenu: [
          { role: 'showSubstitutions', label: copy.showSubstitutions },
          { type: 'separator' },
          { role: 'toggleSmartQuotes', label: copy.smartQuotes },
          { role: 'toggleSmartDashes', label: copy.smartDashes },
          { role: 'toggleTextReplacement', label: copy.textReplacement },
        ],
      },
      {
        label: copy.speech,
        submenu: [
          { role: 'startSpeaking', label: copy.startSpeaking },
          { role: 'stopSpeaking', label: copy.stopSpeaking },
        ],
      },
    )
  } else {
    submenu.push(
      { role: 'delete', label: copy.delete },
      { type: 'separator' },
      { role: 'selectAll', label: copy.selectAll },
    )
  }
  return { role: 'editMenu', label: copy.edit, submenu }
}

function viewMenu(copy: MenuCopy): MenuItemConstructorOptions {
  return {
    role: 'viewMenu',
    label: copy.view,
    submenu: [
      { role: 'reload', label: copy.reload },
      { role: 'forceReload', label: copy.forceReload },
      { role: 'toggleDevTools', label: copy.toggleDevTools },
      { type: 'separator' },
      { role: 'resetZoom', label: copy.actualSize },
      { role: 'zoomIn', label: copy.zoomIn },
      { role: 'zoomOut', label: copy.zoomOut },
      { type: 'separator' },
      { role: 'togglefullscreen', label: copy.toggleFullScreen },
    ],
  }
}

function windowMenu(copy: MenuCopy, isMac: boolean): MenuItemConstructorOptions {
  const submenu: MenuItemConstructorOptions[] = [
    { role: 'minimize', label: copy.minimize },
    { role: 'zoom', label: copy.zoom },
  ]
  submenu.push(...(isMac
    ? [{ type: 'separator' as const }, { role: 'front' as const, label: copy.bringAllToFront }]
    : [{ role: 'close' as const, label: copy.close }]))
  return { role: 'windowMenu', label: copy.window, submenu }
}

function quitMenuItem(copy: MenuCopy): MenuItemConstructorOptions {
  return { role: 'quit', label: copy.quit }
}

export function createWindowsTray(showWindow: () => void): Tray {
  const icon = app.isPackaged
    ? join(process.resourcesPath, 'tray-icon.ico')
    : join(app.getAppPath(), 'build', 'icon.ico')
  const copy = menuCopy()
  const contextMenu = Menu.buildFromTemplate([
    { label: copy.show, click: showWindow },
    { type: 'separator' },
    quitMenuItem(copy),
  ])
  const tray = new Tray(icon)
  tray.setToolTip(app.getName())
  tray.setContextMenu(contextMenu)
  tray.on('click', showWindow)
  return tray
}

export function installApplicationMenu() {
  const isMac = process.platform === 'darwin'
  const isWindows = process.platform === 'win32'
  const existing = Menu.getApplicationMenu()
  if (existing?.getMenuItemById(isWindows ? 'check-for-updates' : 'camera-studio')) return
  const help = existing?.items.find((item) => item.role === 'help')?.submenu
  if (isMac) loadHoldToQuitHelper()
  const copy = menuCopy()
  const checkUpdate = updateMenuItem(copy)
  const settings = createSettingsMenuItem(copy)
  let helpMenu: Menu | MenuItemConstructorOptions[] | undefined = help
  if (!isMac && !isWindows) helpMenu = help ? Menu.buildFromTemplate([...help.items, checkUpdate]) : [checkUpdate]
  const fileCommands: MenuItemConstructorOptions[] = [settings]
  if (isWindows) {
    app.setAboutPanelOptions({
      applicationName: app.getName(),
      applicationVersion: app.getVersion(),
    })
    fileCommands.push({ type: 'separator' }, checkUpdate, { role: 'about', label: copy.about })
  }
  fileCommands.push({ type: 'separator' }, { ...quitMenuItem(copy), accelerator: 'Ctrl+Q' })
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(isMac ? [macAppMenu(copy, checkUpdate, settings)] : []),
    isMac
      ? {
          role: 'fileMenu',
          label: copy.file,
          submenu: [{ role: 'close', label: copy.closeWindow }],
        }
      : {
          role: 'fileMenu',
          label: copy.file,
          submenu: fileCommands,
        },
    editMenu(copy, isMac), viewMenu(copy), windowMenu(copy, isMac),
    ...(helpMenu ? [{ role: 'help' as const, label: copy.help, submenu: helpMenu }] : []),
    ...(!isWindows ? [createCameraMenuItem(copy.cameraStudio)] : []),
  ]))
}
