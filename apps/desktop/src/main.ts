import { join } from 'node:path'
import { BrowserWindow, app, dialog, utilityProcess } from 'electron'
import { bindCameraAgentSession, disposeCameraWindow, installCameraMenu } from './camera-ipc.js'
import { configureDesktopIdentity, resolveDesktopPaths } from './paths.js'
import { startDesktopRuntime, type DesktopRuntime } from './runtime.js'
import { startAutoUpdates } from './updater.js'
import { createMainWindow, createStartupWindow } from './window.js'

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
    ...(process.env.DREAMLOOM_DESKTOP_AGENT_MODE === 'subprocess' ? {
      forkAgent: (env) => utilityProcess.fork(join(app.getAppPath(), 'dist', 'agent-worker.cjs'), [], {
        env,
        serviceName: 'DreamHorse Agent',
      }),
    } : {}),
    cameraStudio: (scope) => bindCameraAgentSession(mainWindow, scope),
    pickDataDirectory: async (current) => {
      if (!mainWindow || mainWindow.isDestroyed()) return null
      const result = await dialog.showOpenDialog(mainWindow, {
        defaultPath: current,
        properties: ['openDirectory', 'createDirectory'],
      })
      return result.canceled ? null : result.filePaths[0] ?? null
    },
    // 关于页与 /api/app-info 读这里:打包版即 CI 从 tag 写入的版本。
    env: { APP_VERSION: app.getVersion(), APP_RUNTIME: 'desktop' },
  })
}

export async function bootstrap(): Promise<void> {
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }

  if (!app.isPackaged) {
    app.dock?.setIcon(join(app.getAppPath(), 'build', 'icon.png'))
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
    mainWindow = await createStartupWindow(parseWebDevUrl(process.env.DREAMLOOM_WEB_DEV_URL) ?? 'http://127.0.0.1')
    runtime = await resolveRuntime()
    if (mainWindow.isDestroyed()) return
    installCameraMenu()
    mainWindow = await createMainWindow(runtime, mainWindow)
    try {
      startAutoUpdates(mainWindow)
    } catch (err) {
      // updater 故障永不阻塞/破坏启动。
      console.error('[updater] startAutoUpdates failed:', err)
    }
  } catch (err) {
    dialog.showErrorBox('梦马启动失败', err instanceof Error ? err.message : String(err))
    app.exit(1)
  }
}

// vitest 下(VITEST=true)不自动启动,由测试显式调用 bootstrap()。
if (process.env.VITEST !== 'true') {
  configureDesktopIdentity(app)
  app
    .whenReady()
    .then(bootstrap)
    .catch((err: unknown) => {
      dialog.showErrorBox('梦马启动失败', err instanceof Error ? err.message : String(err))
      app.exit(1)
    })
}
