import { BrowserWindow, app, dialog } from 'electron'
import { bindCameraAgentSession, disposeCameraWindow, installCameraMenu } from './camera-ipc.js'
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
  return startDesktopRuntime({
    ...resolveDesktopPaths(app),
    cameraStudio: (scope) => bindCameraAgentSession(mainWindow, scope),
    // 关于页与 /api/app-info 读这里:打包版即 CI 从 tag 写入的版本。
    env: { APP_VERSION: app.getVersion(), APP_RUNTIME: 'desktop' },
  })
}

export async function bootstrap(): Promise<void> {
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }

  // 数据目录隔离:非打包(dev shell / 本地内嵌验证)把 Electron 应用名改为
  // 'DreamLoom Dev',使 userData 落到独立的 DreamLoom Dev 应用文件夹,与正式
  // 发布的 DreamLoom 文件夹并列,避免测试数据混进正式数据目录。
  // 必须在首次读取 getPath('userData')(下方的 resolveDesktopPaths)之前调用。
  if (!app.isPackaged) {
    app.setName('DreamLoom Dev')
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

  // 场景先保存和卸载，runtime 仍可为它写入 SQLite。保存失败时保持窗口开启。
  app.on('before-quit', (event) => {
    event.preventDefault()
    runtimeCloseStarted ??= (async () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        try {
          await disposeCameraWindow(mainWindow)
        } catch (error) {
          console.error('[main] Camera Studio could not close:', error)
          runtimeCloseStarted = null
          return
        }
      }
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
    installCameraMenu()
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
