import { BrowserWindow, app, dialog } from 'electron'
import { autoUpdater, type UpdateInfo } from 'electron-updater'

const CONFIRM_RESTART = 0

/**
 * 启动 electron-updater 自动更新。
 *
 * 仅在「已打包」且未设置 DREAMLOOM_DISABLE_AUTO_UPDATE=1 时生效;
 * 开发模式与显式禁用均整体 no-op(不注册监听、不发网络请求)。
 *
 * 安全约定:绝不自动退出正在写作的 App——autoInstallOnAppQuit 恒为 false,
 * 下载完成的更新只在用户于对话框中确认「立即重启安装」后才经
 * autoUpdater.quitAndInstall() 安装。任何 updater 错误只记录,不影响启动与使用。
 */
export function startAutoUpdates(win: BrowserWindow | null): void {
  if (!app.isPackaged) return
  if (process.env.DREAMLOOM_DISABLE_AUTO_UPDATE === '1') return

  autoUpdater.autoDownload = true
  // 永不随退出自动安装:下载完成后必须由用户在对话框中显式确认。
  autoUpdater.autoInstallOnAppQuit = false

  autoUpdater.on('update-available', (info: UpdateInfo) => {
    console.log(`[updater] update available: ${info.version}`)
  })

  autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
    console.log(`[updater] update downloaded: ${info.version}`)
    // 窗口可能已在下载完成后、弹窗前销毁:拒绝必须收口,保持「updater
    // 错误只记录、不影响使用」的约定。
    void promptInstallRestart(win, info.version).catch((err: unknown) => {
      console.error('[updater] promptInstallRestart failed:', err)
    })
  })

  autoUpdater.on('error', (err: Error) => {
    console.error('[updater] error:', err)
  })

  void autoUpdater.checkForUpdates().catch((err: unknown) => {
    console.error('[updater] checkForUpdates failed:', err)
  })
}

async function promptInstallRestart(win: BrowserWindow | null, version: string): Promise<void> {
  const options = {
    type: 'info' as const,
    title: '发现新版本',
    message: `DreamLoom ${version} 已下载完成`,
    detail: '立即重启安装更新,或稍后手动重启。',
    buttons: ['立即重启安装', '稍后'],
    defaultId: CONFIRM_RESTART,
    cancelId: 1,
    noLink: true,
  }
  const { response } = win
    ? await dialog.showMessageBox(win, options)
    : await dialog.showMessageBox(options)
  if (response === CONFIRM_RESTART) {
    autoUpdater.quitAndInstall()
  }
}
