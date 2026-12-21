import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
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
  const pending = new Map<string, Promise<unknown>>()

  // Content-addressed models can be written again while another request reads the same file.
  function inOrder<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const previous = pending.get(key)
    const current = previous ? previous.then(operation, operation) : operation()
    pending.set(key, current)
    return current.finally(() => {
      if (pending.get(key) === current) pending.delete(key)
    })
  }

  return {
    put(key, data) {
      return inOrder(key, async () => {
        const primary = directories()[0]
        // A configured drive may be disconnected. Avoid recreating its mount path.
        if (typeof dir !== 'string') await access(primary)
        const file = join(primary, key)
        await mkdir(dirname(file), { recursive: true })
        await writeFile(file, data)
      })
    },
    get(key) {
      return inOrder(key, async () => {
        for (const directory of directories()) {
          try {
            return await readFile(join(directory, key))
          } catch (err) {
            if ((err as { code?: string }).code !== 'ENOENT') throw err
          }
        }
        return null
      })
    },
    delete(key) {
      return inOrder(key, async () => {
        // Remove fallback copies first so a partial failure cannot reveal an older copy.
        for (const directory of [...directories()].reverse()) {
          await rm(join(directory, key), { force: true })
        }
      })
    },
    async presignedGetUrl() {
      return null
    },
  }
}
