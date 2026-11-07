import { BrowserWindow, app, dialog } from 'electron'
import { resolveDesktopPaths } from './paths.js'
import { startDesktopRuntime, type DesktopRuntime } from './runtime.js'
import { startAutoUpdates } from './updater.js'
import { createMainWindow } from './window.js'

let mainWindow: BrowserWindow | null = null
let runtime: DesktopRuntime | null = null
let runtimeCloseStarted: Promise<void> | null = null

/**
 * 解析 DREAMLOOM_WEB_DEV_URL:仅接受 http(s) URL(标准化为 origin),
 * 其余一律视为未设置,回退到内嵌 runtime。
 */
export function parseWebDevUrl(raw: string | undefined): string | null {
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.origin
  } catch {
    return null
  }
}

async function resolveRuntime(): Promise<DesktopRuntime> {
  const devUrl = parseWebDevUrl(process.env.DREAMLOOM_WEB_DEV_URL)
  if (devUrl) {
    // dev shell:页面由 vite dev server 提供,令牌由 server 侧 proxy 处理。
    return { origin: devUrl, token: '', close: async () => {} }
  }
  const paths = resolveDesktopPaths(app)
  return startDesktopRuntime({
    userDataDir: paths.userDataDir,
    resourcesDir: paths.resourcesDir,
    webDistDir: paths.webDistDir,
  })
}

export async function bootstrap(): Promise<void> {
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }

  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && runtime) {
      void createMainWindow(runtime).then((win) => {
        mainWindow = win
      })
    }
  })

  // 优雅退出:拦截 before-quit,先幂等关闭 runtime(sweep + sqlite),再硬退出。
  app.on('before-quit', (event) => {
    event.preventDefault()
    runtimeCloseStarted ??= (async () => {
      try {
        await runtime?.close()
        app.exit(0)
      } catch (err) {
        // runtime.close() 失败也不能挂起退出路径:带非零码硬退。
        console.error('[main] runtime close failed during quit:', err)
        app.exit(1)
      }
    })()
  })

  try {
    runtime = await resolveRuntime()
    mainWindow = await createMainWindow(runtime)
    try {
      startAutoUpdates(mainWindow)
    } catch (err) {
      // updater 故障永不阻塞/破坏启动。
      console.error('[updater] startAutoUpdates failed:', err)
    }
  } catch (err) {
    dialog.showErrorBox('DreamLoom 启动失败', err instanceof Error ? err.message : String(err))
    app.exit(1)
  }
}

// vitest 下(VITEST=true)不自动启动,由测试显式调用 bootstrap()。
if (process.env.VITEST !== 'true') {
  app
    .whenReady()
    .then(bootstrap)
    .catch((err: unknown) => {
      dialog.showErrorBox('DreamLoom 启动失败', err instanceof Error ? err.message : String(err))
      app.exit(1)
    })
}
