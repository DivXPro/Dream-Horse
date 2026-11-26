import { accessSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ObjectStorage } from './types.js'

/**
 * Local-disk backend. Files live at `<dir>/<key>`, which matches the
 * historical layout (`<assetsDir>/<assetId>`), so objects written by older
 * versions stay readable after the migration away from `assets.storagePath`.
 */
export type LocalStorageDirectories = readonly [primary: string, ...previous: string[]]

export function createLocalObjectStorage(dir: string | (() => LocalStorageDirectories)): ObjectStorage {
  const directories: () => LocalStorageDirectories = typeof dir === 'string' ? () => [dir] : dir
  return {
    async put(key, data) {
      const primary = directories()[0]
      // A configured drive may be disconnected. Avoid recreating its mount path.
      if (typeof dir !== 'string') accessSync(primary)
      const file = join(primary, key)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, data)
    },
    async get(key) {
      for (const directory of directories()) {
        try {
          return readFileSync(join(directory, key))
        } catch (err) {
          if ((err as { code?: string }).code !== 'ENOENT') throw err
        }
      }
      return null
    },
    async delete(key) {
      // Remove fallback copies first so a partial failure cannot reveal an older copy.
      for (const directory of [...directories()].reverse()) {
        rmSync(join(directory, key), { force: true })
      }
    },
    async presignedGetUrl() {
      return null
    },
  }
}
