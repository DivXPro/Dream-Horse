import { app, type BrowserWindow, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { prepareUpdateInstallation, type UpdateInstallation } from './install-update.js'
import { checkForReleaseUpdate, downloadReleaseInstaller, type ReleaseInstaller, type ReleaseUpdateCheck } from './release-update.js'
import { updateChannels, type DesktopUpdateState } from './update-protocol.js'

const idle: DesktopUpdateState = { status: 'idle' }
const windows = new Set<WebContents>()
const automaticUpdateCheckInterval = 60 * 60 * 1000
let state: DesktopUpdateState = idle
let candidate: ReleaseInstaller | null = null
let pendingCheck: Promise<ReleaseUpdateCheck> | null = null
let pendingInstallation: UpdateInstallation | null = null
let installationStarted = false
let automaticUpdateCheckTimer: ReturnType<typeof setInterval> | null = null

export function desktopUpdatesEnabled(): boolean {
  return app.isPackaged && process.env.DREAMLOOM_DISABLE_AUTO_UPDATE !== '1'
}

function updateState(next: DesktopUpdateState) {
  state = next
  for (const contents of windows) {
    if (!contents.isDestroyed()) contents.send(updateChannels.state, next)
  }
}

function showAvailableUpdate() {
  updateState(candidate ? { status: 'available', version: candidate.version } : idle)
}

export function checkForUpdates(): Promise<ReleaseUpdateCheck> {
  if (pendingCheck) return pendingCheck
  pendingCheck = checkForReleaseUpdate(app.getVersion()).then((result) => {
    const release = result.status === 'available' ? result.installer : null
    if (release?.url !== candidate?.url || release?.sha256 !== candidate?.sha256 || release?.size !== candidate?.size) {
      candidate = release
      if (state.status !== 'downloading') showAvailableUpdate()
    }
    return result
  }).finally(() => { pendingCheck = null })
  return pendingCheck
}

function checkForUpdatesInBackground(): void {
  void checkForUpdates().catch((error: unknown) => console.error('[updater] Release check failed:', error))
}

export function startAutomaticUpdateChecks(): () => void {
  if (!desktopUpdatesEnabled() || automaticUpdateCheckTimer) return () => {}

  checkForUpdatesInBackground()
  const timer = setInterval(checkForUpdatesInBackground, automaticUpdateCheckInterval)
  timer.unref()
  automaticUpdateCheckTimer = timer
  return () => {
    if (automaticUpdateCheckTimer !== timer) return
    clearInterval(timer)
    automaticUpdateCheckTimer = null
  }
}

export async function startUpdate(version: string): Promise<void> {
  if (state.status === 'downloading') {
    if (state.version === version && candidate?.version === version) return
    throw new Error('Another update is already downloading')
  }
  if (state.status !== 'available' || !candidate || candidate.version !== version) {
    throw new Error('No matching update is available')
  }
  const release = candidate
  updateState({ status: 'downloading', version, percent: 0 })
  try {
    const path = await downloadReleaseInstaller(release, app.getPath('temp'), (percent) => {
      updateState({ status: 'downloading', version, percent })
    })
    if (candidate !== release) {
      showAvailableUpdate()
      return
    }
    const installation = await prepareUpdateInstallation(path, release)
    if (candidate !== release) {
      await installation.discard()
      showAvailableUpdate()
      return
    }
    pendingInstallation = installation
    installationStarted = false
    updateState({ status: 'installing', version })
    app.quit()
  } catch (error) {
    showAvailableUpdate()
    throw error
  }
}

export async function installPendingUpdate(): Promise<boolean> {
  if (!pendingInstallation || installationStarted) return false
  installationStarted = true
  await pendingInstallation.install()
  return true
}

export async function cancelPendingUpdate(): Promise<boolean> {
  const installation = pendingInstallation
  if (!installation || installationStarted) return false
  pendingInstallation = null
  try {
    await installation.discard()
  } catch (error) {
    console.error('[updater] Could not discard staged update:', error)
  }
  showAvailableUpdate()
  return true
}

export function attachDesktopUpdates(win: BrowserWindow, origin: string): void {
  const { webContents } = win
  const enabled = desktopUpdatesEnabled()
  function requireMainFrame(event: IpcMainInvokeEvent) {
    const frame = event.senderFrame
    if (event.sender !== webContents || frame?.parent !== null || URL.parse(frame.url)?.origin !== origin) {
      throw new Error('Unknown desktop update renderer')
    }
  }

  webContents.ipc.handle(updateChannels.getState, (event) => {
    requireMainFrame(event)
    return enabled ? state : idle
  })
  if (!enabled) return

  webContents.ipc.handle(updateChannels.start, (event, version: unknown) => {
    requireMainFrame(event)
    if (typeof version !== 'string') throw new Error('Update version is required')
    return startUpdate(version)
  })
  windows.add(webContents)
  win.once('closed', () => windows.delete(webContents))
}
