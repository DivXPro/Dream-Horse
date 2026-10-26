import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ObjectStorage } from './types.js'

/**
 * Local-disk backend. Files live at `<dir>/<key>`, which matches the
 * historical layout (`<assetsDir>/<assetId>`), so objects written by older
 * versions stay readable after the migration away from `assets.storagePath`.
 */
export function createLocalObjectStorage(dir: string): ObjectStorage {
  return {
    async put(key, data) {
      mkdirSync(dirname(join(dir, key)), { recursive: true })
      writeFileSync(join(dir, key), data)
    },
    async get(key) {
      try {
        return readFileSync(join(dir, key))
      } catch (err) {
        if ((err as { code?: string }).code === 'ENOENT') return null
        throw err
      }
    },
    async delete(key) {
      try {
        rmSync(join(dir, key))
      } catch (err) {
        if ((err as { code?: string }).code !== 'ENOENT') throw err
      }
    },
    async presignedGetUrl() {
      return null
    },
  }
}
