import { join } from 'node:path'
import { app } from 'electron'

export function loadHoldToQuitHelper(): void {
  const directory = app.isPackaged ? join(process.resourcesPath, 'native') : join(app.getAppPath(), 'dist')
  require(join(directory, 'hold-to-quit.node'))
}
