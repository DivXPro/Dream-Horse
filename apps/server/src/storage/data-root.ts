import { randomUUID } from 'node:crypto'
import {
  accessSync, constants, existsSync, lstatSync, mkdirSync, opendirSync, readFileSync, realpathSync,
  renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { copyFile, mkdir, mkdtemp, opendir, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { z } from 'zod'
import { backupSqlite, lockLocalDataRoot } from '../db/index.js'
import { interactionPluginCacheDirectory } from '../interaction-plugins/registry.js'
import { createLocalObjectStorage, type LocalStorageDirectories } from './local.js'

const directoryPath = z.string().refine((value) => isAbsolute(value) && !value.includes('\0'))
const stateSchema = z.object({
  directory: directoryPath,
  pending: z.object({ directory: directoryPath, id: z.string().uuid() }).optional(),
})
const legacyDirectoriesSchema = z.tuple([directoryPath]).rest(directoryPath)
type RootState = z.infer<typeof stateSchema>

const errors = {
  INVALID_DATA_ROOT: 'Choose an accessible, writable folder.',
  DATA_ROOT_NOT_EMPTY: 'Choose an empty folder.',
  DATA_ROOT_OVERLAP: 'Choose a folder outside the existing data and media directories.',
}

export class DataRootError extends Error {
  constructor(readonly code: keyof typeof errors) {
    super(errors[code])
  }
}

function isMissing(error: unknown): boolean {
  return (error as { code?: string }).code === 'ENOENT'
}

function canonicalIfPresent(path: string): string {
  try {
    return realpathSync(path)
  } catch (error) {
    const code = (error as { code?: string }).code
    if (code !== 'ENOENT' && code !== 'EACCES' && code !== 'EPERM') throw error
    return path
  }
}

function overlaps(a: string, b: string): boolean {
  const contains = (parent: string, child: string) => {
    const path = relative(parent, child)
    return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path))
  }
  return contains(a, b) || contains(b, a)
}

function writableDirectory(input: unknown): string {
  const parsed = directoryPath.safeParse(input)
  if (!parsed.success) throw new DataRootError('INVALID_DATA_ROOT')
  try {
    const directory = realpathSync(parsed.data)
    accessSync(directory, constants.R_OK | constants.W_OK | constants.X_OK)
    return directory
  } catch {
    throw new DataRootError('INVALID_DATA_ROOT')
  }
}

function requireEmpty(directory: string): void {
  let handle
  try {
    handle = opendirSync(directory)
  } catch {
    throw new DataRootError('INVALID_DATA_ROOT')
  }
  try {
    if (handle.readSync() !== null) throw new DataRootError('DATA_ROOT_NOT_EMPTY')
  } finally {
    handle.closeSync()
  }
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    if (!isMissing(error)) throw error
    return undefined
  }
}

function writeJson(path: string, value: unknown): void {
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
    renameSync(temporary, path)
  } finally {
    rmSync(temporary, { force: true })
  }
}

/** Overlay legacy objects in their original lookup order. Publish each file atomically. */
async function copyMedia(source: string, destination: string, overwrite = false): Promise<void> {
  await mkdir(destination, { recursive: true })
  const entries = await opendir(source)
  for await (const entry of entries) {
    const from = join(source, entry.name)
    const to = join(destination, entry.name)
    if (entry.isDirectory()) {
      if (existsSync(to) && !lstatSync(to).isDirectory()) throw new Error(`Expected a media directory at ${to}`)
      await copyMedia(from, to, overwrite)
      continue
    }
    if (!entry.isFile()) throw new Error(`Unsupported media file at ${from}`)
    if (!overwrite && existsSync(to)) continue
    const temporary = join(destination, `.dreamhorse-copy-${randomUUID()}`)
    try {
      await copyFile(from, temporary, constants.COPYFILE_EXCL)
      await rename(temporary, to)
    } finally {
      await rm(temporary, { force: true })
    }
  }
}

function readLegacyMedia(root: string, envDirectory?: string) {
  const assets = join(root, 'assets')
  mkdirSync(assets, { recursive: true })
  const config = join(root, 'media-storage.json')
  const archive = join(root, 'media-storage.migrated.json')
  const raw = readJson(config)
  const saved = raw === undefined ? [] : legacyDirectoriesSchema.parse(raw)
  const firstImport = !existsSync(archive) && !existsSync(join(root, migrationMarker))
  const previous = envDirectory && (raw !== undefined || firstImport) ? [...saved, envDirectory] : saved
  const media = [...new Set([...previous, assets].map(canonicalIfPresent))]
  const local = canonicalIfPresent(assets)
  return {
    assets,
    directories: media as [string, ...string[]],
    async merge() {
      if (local !== assets) throw new Error(`Media folder is linked outside the data root: ${assets}`)
      const localIndex = media.indexOf(assets)
      for (const directory of media) {
        if (directory !== assets && overlaps(directory, assets)) throw new Error(`Media folders overlap: ${directory}`)
      }
      for (const directory of media.slice(localIndex + 1)) await copyMedia(directory, assets)
      for (const directory of media.slice(0, localIndex).reverse()) await copyMedia(directory, assets, true)
      if (raw !== undefined) renameSync(config, archive)
      else if (media.length > 1) writeJson(archive, previous)
    },
  }
}

const migrationMarker = '.dreamhorse-migration'
const lockName = '.dreamhorse-data-root.lock'

function requireExistingDataRoot(directory: string): void {
  try {
    if (realpathSync(directory) === directory && lstatSync(join(directory, 'app.db')).isFile()) return
  } catch (error) {
    throw new Error(`The selected data root is unavailable: ${directory}`, { cause: error })
  }
  throw new Error(`The selected data root is unavailable: ${directory}`)
}

function preparedDestination(pending: NonNullable<RootState['pending']>): boolean {
  return readJson(join(pending.directory, migrationMarker)) === pending.id
}

async function prepareDestination(source: string, pending: NonNullable<RootState['pending']>): Promise<void> {
  const destination = pending.directory
  const parent = dirname(destination)
  if (realpathSync(parent) !== parent) throw new DataRootError('INVALID_DATA_ROOT')
  if (existsSync(destination)) {
    if (writableDirectory(destination) !== destination) throw new DataRootError('INVALID_DATA_ROOT')
    requireEmpty(destination)
  }

  // Stage on the destination volume. The final rename publishes the complete data tree.
  const staging = await mkdtemp(join(parent, '.dreamhorse-data-'))
  try {
    await backupSqlite(join(source, 'app.db'), join(staging, 'app.db'))
    const settingsKey = join(source, 'provider-settings.key')
    if (existsSync(settingsKey)) await copyFile(settingsKey, join(staging, 'provider-settings.key'))
    await copyMedia(join(source, 'assets'), join(staging, 'assets'))
    const pluginCache = join(source, interactionPluginCacheDirectory)
    if (existsSync(pluginCache) && lstatSync(pluginCache).isDirectory()) {
      await copyMedia(pluginCache, join(staging, interactionPluginCacheDirectory))
    }
    await writeFile(join(staging, migrationMarker), JSON.stringify(pending.id), { mode: 0o600 })
    try {
      await rmdir(destination)
    } catch (error) {
      if (!isMissing(error)) throw error
    }
    await rename(staging, destination)
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

export async function openLocalDataRoot(base: string, legacyAssetDir?: string) {
  const anchor = realpathSync(base)
  const locks = [lockLocalDataRoot(join(anchor, lockName))]
  const close = () => {
    for (const release of locks.splice(0).reverse()) release()
  }
  const config = join(anchor, 'data-root.json')
  try {
    const raw = readJson(config)
    let state: RootState = raw === undefined ? { directory: anchor } : stateSchema.parse(raw)
    let migrationFailed = false
    let active = state.directory
    if (active !== anchor) {
      requireExistingDataRoot(active)
      locks.push(lockLocalDataRoot(join(active, lockName)))
    }

    const legacy = readLegacyMedia(active, active === anchor ? legacyAssetDir : undefined)
    let legacyMerged = false
    let media: LocalStorageDirectories = legacy.directories
    try {
      await legacy.merge()
      legacyMerged = true
      media = [legacy.assets]
      if (state.pending && !preparedDestination(state.pending)) {
        await prepareDestination(active, state.pending)
      }
    } catch (error) {
      console.error('[data-root] migration failed:', error)
      migrationFailed = true
    }

    if (state.pending && !migrationFailed) {
      active = state.pending.directory
      requireExistingDataRoot(active)
      locks.push(lockLocalDataRoot(join(active, lockName)))
      media = [join(active, 'assets')]
      state = { directory: active }
      // If publishing the selection fails, stop startup. The next launch can
      // finish the selection using the published destination's migration marker.
      writeJson(config, state)
    }

    return {
      directory: active,
      storage: createLocalObjectStorage(() => media),
      close,
      view: () => ({
        directory: active,
        pendingDirectory: state.pending?.directory ?? null,
        migrationFailed,
      }),
      schedule(input: unknown) {
        const directory = writableDirectory(input)
        if (directory === active) {
          if (state.pending) {
            const next = { directory: active }
            writeJson(config, next)
            state = next
            migrationFailed = !legacyMerged
          }
          return
        }
        if (directory === state.pending?.directory) return
        if ([anchor, active, ...legacy.directories].some((existing) => overlaps(existing, directory))) {
          throw new DataRootError('DATA_ROOT_OVERLAP')
        }
        requireEmpty(directory)
        // Staging is created beside the selected directory, on its filesystem.
        const parent = writableDirectory(dirname(directory))
        if (lstatSync(parent).dev !== lstatSync(directory).dev) throw new DataRootError('INVALID_DATA_ROOT')
        const next = { directory: active, pending: { directory, id: randomUUID() } }
        writeJson(config, next)
        state = next
        migrationFailed = !legacyMerged
      },
    }
  } catch (error) {
    close()
    throw error
  }
}

export type LocalDataRoot = Awaited<ReturnType<typeof openLocalDataRoot>>
