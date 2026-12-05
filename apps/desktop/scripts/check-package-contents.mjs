import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { listPackage } from '@electron/asar'

function isDevelopmentPath(entry) {
  const path = entry.replaceAll('\\', '/').toLowerCase()
  const name = path.split('/').at(-1)
  return name === '.env' || name.startsWith('.env.') ||
    /\.(?:db|sqlite3?)(?:-(?:wal|shm|journal))?$/.test(name) ||
    /(?:^|\/)node_modules\/@dreamloom(?:\/|$)/.test(path) ||
    /(?:^|\/)node_modules\/forma-3d(?:\/|$)/.test(path) ||
    /^(?:forma(?:-[\w-]+)?\.wasm|formamodel\.worker(?:-[\w-]+)?\.js|forma-3d-[\w.-]+\.tgz)$/.test(name) ||
    /(?:^|\/)server-resources\/(?:data|assets)(?:\/|$)/.test(path)
}

export default async function checkPackageContents({ appOutDir, packager }) {
  const archive = join(packager.getResourcesDir(appOutDir), 'app.asar')
  const looseFiles = await readdir(appOutDir, { recursive: true })
  const unexpected = listPackage(archive).find(isDevelopmentPath) ?? looseFiles.find(isDevelopmentPath)
  if (unexpected) {
    throw new Error(`Unexpected file in desktop package: ${unexpected}`)
  }
}
