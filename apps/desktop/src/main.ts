import { join } from 'node:path'
import { BrowserWindow, app, dialog, utilityProcess, type Tray } from 'electron'
import { createWindowsTray, installApplicationMenu } from './application-menu.js'
import { bindCameraAgentSession, disposeCameraWindow } from './camera-ipc.js'
import { configureDesktopIdentity, resolveDesktopPaths } from './paths.js'
import { startDesktopRuntime, type DesktopRuntime } from './runtime.js'
import { cancelPendingUpdate, installPendingUpdate, startAutomaticUpdateChecks } from './updater.js'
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
  const paths = resolveDesktopPaths(app)
  // The bundled server runs as CommonJS and the SDK is not shipped as a Node dependency.
  process.env.DREAMLOOM_STAGE_KERNEL_PATH ??= app.isPackaged
    ? join(paths.resourcesDir, 'stage-kernel.wasm')
    : join(paths.resourcesDir, 'node_modules/@dreamerbird/workbench/dist/scene/modeling/kernel.wasm')
  process.env.DREAMLOOM_STAGE_MODEL_DIR ??= join(paths.webDistDir, 'camera-studio-catalog', 'models')
  return startDesktopRuntime({
    ...paths,
    ...(process.env.DREAMLOOM_DESKTOP_AGENT_MODE === 'subprocess' ? {
      forkAgent: (env) => utilityProcess.fork(join(app.getAppPath(), 'dist', 'agent-worker.cjs'), [], {
        env,
        serviceName: 'DreamHorse Agent',
      }),
    } : {}),
    cameraStudio: (scope, lifetime) => bindCameraAgentSession(mainWindow, scope, lifetime),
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

  const isWindows = process.platform === 'win32'
  let quitting = false
  let tray: Tray | undefined

  function showWindow(win: BrowserWindow | null) {
    if (!win || win.isDestroyed() || quitting) return
    if (win.isMinimized()) win.restore()
    if (!win.isVisible()) win.show()
    win.focus()
  }

  function attachCloseToTray(win: BrowserWindow) {
    win.on('close', (event) => {
      if (quitting) return
      event.preventDefault()
      try {
        tray ??= createWindowsTray(() => showWindow(win))
      } catch (error) {
        console.error('[main] Could not create Windows tray:', error)
        return
      }
      win.hide()
    })
  }

  app.on('second-instance', () => showWindow(mainWindow))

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
  let savingScene = false
  app.on('before-quit', (event) => {
    if (savingScene) {
      event.preventDefault()
      return
    }
    const save = mainWindow && !mainWindow.isDestroyed() && disposeCameraWindow(mainWindow)
    if (!save) {
      quitting = true
      return
    }
    event.preventDefault()
    savingScene = true
    void save.then(() => {
      savingScene = false
      app.quit()
    }, (error: unknown) => {
      savingScene = false
      console.error('[main] Camera Studio could not close:', error)
      void cancelPendingUpdate()
    })
  })

  app.on('will-quit', (event) => {
    event.preventDefault()
    runtimeCloseStarted ??= (async () => {
      try {
        tray?.destroy()
        await runtime?.close()
      } catch (err) {
        // runtime.close() 失败也不能挂起退出路径:带非零码硬退。
        console.error('[main] runtime close failed during quit:', err)
        app.exit(1)
        return
      }
      try {
        await installPendingUpdate()
      } catch (err) {
        console.error('[main] Could not start the update installer:', err)
        dialog.showErrorBox('梦马更新失败', err instanceof Error ? err.message : String(err))
        app.exit(1)
        return
      }
      app.exit(0)
    })()
  })

  try {
    installApplicationMenu()
    startAutomaticUpdateChecks()
    const webOrigin = parseWebDevUrl(process.env.DREAMLOOM_WEB_DEV_URL) ?? 'http://127.0.0.1'
    mainWindow = await createStartupWindow(webOrigin, isWindows ? attachCloseToTray : undefined)
    if (quitting || mainWindow.isDestroyed()) return
    runtime = await resolveRuntime()
    if (quitting || mainWindow.isDestroyed()) return
    mainWindow = await createMainWindow(runtime, mainWindow)
  } catch (err) {
    // Closing the startup window can abort loadFile before the first navigation completes.
    if (quitting) return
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
