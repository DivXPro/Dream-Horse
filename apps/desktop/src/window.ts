import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, shell } from 'electron'
import { attachCameraIpc } from './camera-ipc.js'
import type { DesktopRuntime } from './runtime.js'

const TOKEN_HEADER = 'X-DreamLoom-Local-Token'

function newMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    autoHideMenuBar: process.platform !== 'win32',
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hidden', titleBarOverlay: true } : {}),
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
  await win.loadURL(runtime.origin)
  return win
}
