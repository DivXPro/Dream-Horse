import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, Menu, nativeTheme, shell, type IpcMainInvokeEvent } from 'electron'
import { attachCameraIpc } from './camera-ipc.js'
import type { DesktopRuntime } from './runtime.js'
import { macWindowControlChannels, windowChromeChannels } from './window-chrome-protocol.js'

const TOKEN_HEADER = 'X-DreamLoom-Local-Token'

function windowsTitleBarOverlay() {
  return {
    color: '#00000000',
    symbolColor: nativeTheme.shouldUseDarkColors ? '#eeeeec' : '#21201c',
    height: 32,
  }
}

function attachWindowsChrome(win: BrowserWindow, origin: string) {
  const { ipc } = win.webContents
  const refreshOverlay = () => win.setTitleBarOverlay(windowsTitleBarOverlay())
  nativeTheme.on('updated', refreshOverlay)
  win.once('closed', () => nativeTheme.off('updated', refreshOverlay))

  function requireMainFrame(event: IpcMainInvokeEvent) {
    const frame = event.senderFrame
    if (frame?.parent !== null || URL.parse(frame.url)?.origin !== origin) {
      throw new Error('Unknown window chrome renderer')
    }
  }

  ipc.handle(windowChromeChannels.listMenu, (event) => {
    requireMainFrame(event)
    return Menu.getApplicationMenu()?.items.flatMap((item, index) => (
      item.submenu && item.visible && item.enabled ? [{ index, label: item.label.replace(/&(.)/g, '$1') }] : []
    )) ?? []
  })
  ipc.handle(windowChromeChannels.openMenu, (event, index: unknown, x: unknown, y: unknown) => {
    requireMainFrame(event)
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
    requireMainFrame(event)
    if (theme === 'light' || theme === 'dark' || theme === 'system') nativeTheme.themeSource = theme
  })
}

function attachMacWindowControls(win: BrowserWindow, origin: string) {
  const { ipc } = win.webContents

  function requireMainFrame(event: IpcMainInvokeEvent) {
    const frame = event.senderFrame
    if (frame?.parent !== null || URL.parse(frame.url)?.origin !== origin) {
      throw new Error('Unknown window chrome renderer')
    }
  }

  ipc.handle(macWindowControlChannels.minimize, (event) => {
    requireMainFrame(event)
    win.minimize()
  })
  ipc.handle(macWindowControlChannels.toggleFullScreen, (event) => {
    requireMainFrame(event)
    win.setFullScreen(!win.isFullScreen())
  })
  ipc.handle(macWindowControlChannels.close, (event) => {
    requireMainFrame(event)
    win.close()
  })
}

function newMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hidden' } : {}),
    ...(process.platform === 'win32' ? { titleBarStyle: 'hidden', titleBarOverlay: windowsTitleBarOverlay() } : {}),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
      preload: typeof __dirname === 'undefined'
        ? fileURLToPath(new URL('../dist/camera-preload.cjs', import.meta.url))
        : join(__dirname, 'camera-preload.cjs'),
    },
  })

  win.once('ready-to-show', () => win.show())

  return win
}

export async function createStartupWindow(webOrigin: string): Promise<BrowserWindow> {
  const win = newMainWindow()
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

  attachCameraIpc(win, runtime)
  if (process.platform === 'darwin') {
    win.setWindowButtonVisibility(false)
    attachMacWindowControls(win, runtime.origin)
  }
  if (process.platform === 'win32') attachWindowsChrome(win, runtime.origin)
  await win.loadURL(runtime.origin)
  return win
}
