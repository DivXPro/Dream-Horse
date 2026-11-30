import { app, shell, type BrowserWindow, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { checkForReleaseUpdate, downloadReleaseInstaller, type ReleaseInstaller, type ReleaseUpdateCheck } from './release-update.js'
import { updateChannels, type DesktopUpdateState } from './update-protocol.js'

const idle: DesktopUpdateState = { status: 'idle' }
const windows = new Set<WebContents>()
let state: DesktopUpdateState = idle
let candidate: ReleaseInstaller | null = null
let installerPath: string | null = null
let checked = false
let pendingCheck: Promise<ReleaseUpdateCheck> | null = null
let opening = false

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
  installerPath = null
  updateState(candidate ? { status: 'available', version: candidate.version } : idle)
}

export function checkForUpdates(): Promise<ReleaseUpdateCheck> {
  if (pendingCheck) return pendingCheck
  checked = true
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

async function download() {
  if (state.status !== 'available' || !candidate) return
  const release = candidate
  const { version } = release
  updateState({ status: 'downloading', version, percent: 0 })
  try {
    const path = await downloadReleaseInstaller(release, app.getPath('temp'), (percent) => {
      updateState({ status: 'downloading', version, percent })
    })
    if (candidate === release) {
      installerPath = path
      updateState({ status: 'ready', version })
    } else {
      showAvailableUpdate()
    }
  } catch (error) {
    showAvailableUpdate()
    throw error
  }
}

async function openInstaller() {
  if (state.status !== 'ready' || !installerPath || opening) return
  opening = true
  try {
    const error = await shell.openPath(installerPath)
    if (error) throw new Error(error)
  } finally {
    opening = false
  }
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

  webContents.ipc.handle(updateChannels.download, (event) => {
    requireMainFrame(event)
    return download()
  })
  webContents.ipc.handle(updateChannels.openInstaller, (event) => {
    requireMainFrame(event)
    return openInstaller()
  })
  windows.add(webContents)
  win.once('closed', () => windows.delete(webContents))

  if (!checked) void checkForUpdates().catch((error: unknown) => console.error('[updater] Release check failed:', error))
}
