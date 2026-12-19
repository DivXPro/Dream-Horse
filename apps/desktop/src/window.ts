import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, Menu, nativeTheme, screen, shell, type IpcMainInvokeEvent, type Rectangle } from 'electron'
import { attachCameraIpc } from './camera-ipc.js'
import { attachAgentPluginIpc } from './agent-plugins-ipc.js'
import type { DesktopRuntime } from './runtime.js'
import { attachDesktopUpdates } from './updater.js'
import { windowChromeChannels } from './window-chrome-protocol.js'
import {
  windowControlsChannels,
  type WindowControlState,
  type WindowTileMode,
} from './window-controls-protocol.js'

const TOKEN_HEADER = 'X-DreamLoom-Local-Token'

function windowsTitleBarOverlay() {
  return {
    color: '#00000000',
    symbolColor: nativeTheme.shouldUseDarkColors ? '#eeeeec' : '#21201c',
    height: 32,
  }
}

function requireMainFrame(event: IpcMainInvokeEvent, origin: string) {
  const frame = event.senderFrame
  if (frame?.parent !== null || URL.parse(frame.url)?.origin !== origin) {
    throw new Error('Unknown window chrome renderer')
  }
}

function attachWindowsChrome(win: BrowserWindow, origin: string) {
  const { ipc } = win.webContents
  const refreshOverlay = () => win.setTitleBarOverlay(windowsTitleBarOverlay())
  nativeTheme.on('updated', refreshOverlay)
  win.once('closed', () => nativeTheme.off('updated', refreshOverlay))

  ipc.handle(windowChromeChannels.listMenu, (event) => {
    requireMainFrame(event, origin)
    return Menu.getApplicationMenu()?.items.flatMap((item, index) => (
      item.submenu && item.visible && item.enabled ? [{ index, label: item.label.replace(/&(.)/g, '$1') }] : []
    )) ?? []
  })
  ipc.handle(windowChromeChannels.openMenu, (event, index: unknown, x: unknown, y: unknown) => {
    requireMainFrame(event, origin)
    if (typeof index !== 'number' || !Number.isSafeInteger(index) ||
      typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) return
    const item = Menu.getApplicationMenu()?.items[index]
    if (!item?.visible || !item.enabled || !item.submenu) return

    // Electron positions Windows popups in content-relative device-independent pixels.
    const zoom = win.webContents.getZoomFactor()
    const { width, height } = win.getContentBounds()
    const left = Math.round(x * zoom)
    const top = Math.round(y * zoom)
    if (left < 0 || left >= width || top < 0 || top >= height) return
    item.submenu.popup({ window: win, x: left, y: top })
  })
  ipc.handle(windowChromeChannels.setTheme, (event, theme: unknown) => {
    requireMainFrame(event, origin)
    if (theme === 'light' || theme === 'dark' || theme === 'system') nativeTheme.themeSource = theme
  })
}

function relativeWindowPosition(offset: number, availableSpace: number) {
  return availableSpace > 0 ? Math.min(1, Math.max(0, offset / availableSpace)) : 0.5
}

function attachMacWindowControls(win: BrowserWindow, origin: string) {
  const { ipc } = win.webContents
  win.setWindowButtonVisibility(win.isFullScreen())

  const currentDisplay = () => screen.getDisplayMatching(win.getBounds())
  let reportedDisplayId: number | undefined
  const state = (displayId = currentDisplay().id): WindowControlState => {
    reportedDisplayId = displayId
    return {
      focused: win.isFocused(),
      fullScreen: win.isFullScreen(),
      displays: screen.getAllDisplays().map(({ id, label }, index) => ({
        id,
        label,
        index: index + 1,
        current: id === displayId,
      })),
    }
  }

  const emitState = () => {
    if (!win.isDestroyed()) win.webContents.send(windowControlsChannels.stateChanged, state())
  }

  const onBoundsChange = () => {
    if (win.isDestroyed()) return
    const { id } = currentDisplay()
    if (id !== reportedDisplayId) win.webContents.send(windowControlsChannels.stateChanged, state(id))
  }

  const applyTile = (mode: WindowTileMode) => {
    if (win.isMaximized()) win.unmaximize()
    const { workArea } = screen.getDisplayMatching(win.getBounds())
    const leftWidth = Math.floor(workArea.width / 2)
    const rightWidth = workArea.width - leftWidth
    const topHeight = Math.floor(workArea.height / 2)
    const bottomHeight = workArea.height - topHeight
    const bounds: Rectangle = (() => {
      switch (mode) {
        case 'left':
          return { x: workArea.x, y: workArea.y, width: leftWidth, height: workArea.height }
        case 'right':
          return { x: workArea.x + leftWidth, y: workArea.y, width: rightWidth, height: workArea.height }
        case 'top':
          return { x: workArea.x, y: workArea.y, width: workArea.width, height: topHeight }
        case 'bottom':
          return { x: workArea.x, y: workArea.y + topHeight, width: workArea.width, height: bottomHeight }
        case 'topLeft':
          return { x: workArea.x, y: workArea.y, width: leftWidth, height: topHeight }
        case 'topRight':
          return { x: workArea.x + leftWidth, y: workArea.y, width: rightWidth, height: topHeight }
        case 'bottomLeft':
          return { x: workArea.x, y: workArea.y + topHeight, width: leftWidth, height: bottomHeight }
        case 'bottomRight':
          return { x: workArea.x + leftWidth, y: workArea.y + topHeight, width: rightWidth, height: bottomHeight }
        case 'fill':
          return workArea
      }
    })()
    win.setBounds(bounds)
  }

  ipc.handle(windowControlsChannels.close, (event) => {
    requireMainFrame(event, origin)
    setImmediate(() => {
      if (!win.isDestroyed()) win.close()
    })
  })
  ipc.handle(windowControlsChannels.minimize, (event) => {
    requireMainFrame(event, origin)
    win.minimize()
    emitState()
  })
  ipc.handle(windowControlsChannels.toggleFullScreen, (event) => {
    requireMainFrame(event, origin)
    win.setFullScreen(!win.isFullScreen())
  })
  ipc.handle(windowControlsChannels.zoom, (event) => {
    requireMainFrame(event, origin)
    if (win.isFullScreen()) win.setFullScreen(false)
    else if (win.isMaximized()) win.unmaximize()
    else win.maximize()
  })
  ipc.handle(windowControlsChannels.tile, (event, mode: unknown) => {
    requireMainFrame(event, origin)
    if (win.isFullScreen()) return
    if (
      mode !== 'left' && mode !== 'right' && mode !== 'top' && mode !== 'bottom' &&
      mode !== 'topLeft' && mode !== 'topRight' && mode !== 'bottomLeft' && mode !== 'bottomRight' &&
      mode !== 'fill'
    ) return
    applyTile(mode)
  })
  ipc.handle(windowControlsChannels.moveToDisplay, (event, displayId: unknown) => {
    requireMainFrame(event, origin)
    if (!Number.isSafeInteger(displayId) || win.isFullScreen()) return
    const target = screen.getAllDisplays().find(({ id }) => id === displayId)
    if (!target) return
    const bounds = win.getBounds()
    const source = screen.getDisplayMatching(bounds)
    if (source.id === target.id) return

    const from = source.workArea
    const to = target.workArea
    const width = Math.min(bounds.width, to.width)
    const height = Math.min(bounds.height, to.height)
    const relativeX = relativeWindowPosition(bounds.x - from.x, from.width - bounds.width)
    const relativeY = relativeWindowPosition(bounds.y - from.y, from.height - bounds.height)
    if (win.isMaximized()) win.unmaximize()
    win.setBounds({
      x: to.x + Math.round(relativeX * (to.width - width)),
      y: to.y + Math.round(relativeY * (to.height - height)),
      width,
      height,
    })
    onBoundsChange()
  })
  ipc.handle(windowControlsChannels.getState, (event) => {
    requireMainFrame(event, origin)
    return state()
  })

  win.on('focus', emitState)
  win.on('blur', emitState)
  win.on('enter-full-screen', () => {
    win.setWindowButtonVisibility(true)
    emitState()
  })
  win.on('leave-full-screen', () => {
    win.setWindowButtonVisibility(false)
    emitState()
  })
  win.on('move', onBoundsChange)
  win.on('resize', onBoundsChange)

  screen.on('display-added', emitState)
  screen.on('display-removed', emitState)
  screen.on('display-metrics-changed', emitState)
  win.once('closed', () => {
    screen.off('display-added', emitState)
    screen.off('display-removed', emitState)
    screen.off('display-metrics-changed', emitState)
  })
}

function cameraWebPreferences() {
  return {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    spellcheck: false,
    preload: typeof __dirname === 'undefined'
      ? fileURLToPath(new URL('../dist/camera-preload.cjs', import.meta.url))
      : join(__dirname, 'camera-preload.cjs'),
  }
}

function createBackgroundCameraWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    skipTaskbar: true,
    webPreferences: { ...cameraWebPreferences(), backgroundThrottling: false },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.on('will-redirect', (event) => event.preventDefault())
  return win
}

function newMainWindow(): BrowserWindow {
  const isMac = process.platform === 'darwin'
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: isMac ? 600 : 960,
    minHeight: isMac ? 360 : 600,
    show: false,
    autoHideMenuBar: true,
    ...(isMac ? { titleBarStyle: 'hidden', titleBarOverlay: true } : {}),
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden', titleBarOverlay: windowsTitleBarOverlay() } : {}),
    webPreferences: cameraWebPreferences(),
  })

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show()
  })

  return win
}

export async function createStartupWindow(
  webOrigin: string,
  onCreated?: (win: BrowserWindow) => void,
): Promise<BrowserWindow> {
  const win = newMainWindow()
  onCreated?.(win)
  const webRoot = app.isPackaged
    ? join(process.resourcesPath, 'web')
    : join(app.getAppPath(), '..', 'web', 'public')
  const [preference] = await win.webContents.session.cookies.get({ url: webOrigin, name: 'dreamhorse_theme' }).catch(() => [])
  const theme = preference?.value
  if (process.platform === 'win32') {
    nativeTheme.themeSource = theme === 'dark' || theme === 'light' ? theme : 'system'
    win.setTitleBarOverlay(windowsTitleBarOverlay())
  }
  await win.loadFile(join(webRoot, 'brand', 'startup.html'), {
    query: theme === 'dark' || theme === 'light' ? { theme } : {},
  })
  return win
}

/**
 * 创建主窗口并挂好安全边界:
 * - webPreferences 关闭 nodeIntegration、开启 contextIsolation + sandbox;
 * - 仅对 runtime.origin 注入本地令牌请求头;
 * - window.open 一律拒绝,合法 HTTPS 外链交给系统浏览器;
 * - will-navigate 阻止导航离开 runtime.origin。
 */
export async function createMainWindow(runtime: DesktopRuntime, win = newMainWindow()): Promise<BrowserWindow> {
  // 令牌注入:dev shell(token 为空)由 vite proxy 自行处理,这里跳过。
  if (runtime.token) {
    win.webContents.session.webRequest.onBeforeSendHeaders(
      { urls: [`${runtime.origin}/*`, `${runtime.origin.replace(/^http/, 'ws')}/*`] },
      (details, callback) => {
        details.requestHeaders[TOKEN_HEADER] = runtime.token
        callback({ requestHeaders: details.requestHeaders })
      },
    )
  }

  // 新窗口/外链:除 https: 交给系统浏览器外全部拒绝。
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      if (new URL(url).protocol === 'https:') void shell.openExternal(url)
    } catch {
      // 非法 URL:静默拒绝。
    }
    return { action: 'deny' }
  })

  // 禁止导航离开内嵌 origin(防止被页面脚本带离本地 runtime)。
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== runtime.origin && !url.startsWith(`${runtime.origin}/`)) {
      event.preventDefault()
    }
  })

  attachCameraIpc(win, runtime, createBackgroundCameraWindow)
  attachDesktopUpdates(win, runtime.origin)
  if (runtime.agentPluginsDir) {
    attachAgentPluginIpc(win, {
      origin: runtime.origin,
      rootDir: runtime.agentPluginsDir,
      ...(runtime.agentPluginCatalogUrl ? { catalogUrl: runtime.agentPluginCatalogUrl } : {}),
    })
  }
  if (process.platform === 'darwin') attachMacWindowControls(win, runtime.origin)
  if (process.platform === 'win32') attachWindowsChrome(win, runtime.origin)
  await win.loadURL(runtime.origin)
  return win
}
