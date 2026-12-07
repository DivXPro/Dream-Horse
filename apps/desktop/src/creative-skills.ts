import { createHash } from 'node:crypto'
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'

const SNAPSHOT_FILE = '.dreamhorse-bundled-sha256'

async function statIfPresent(path: string) {
  try {
    return await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

async function packageDigest(directory: string): Promise<string | undefined> {
  if (!(await lstat(directory)).isDirectory()) return undefined
  const entries = await readdir(directory, { recursive: true, withFileTypes: true })
  const items: Array<[path: string, file: boolean]> = []
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isFile()) return undefined
    const path = relative(directory, join(entry.parentPath, entry.name))
    if (path !== SNAPSHOT_FILE) items.push([path, entry.isFile()])
  }
  items.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  const hash = createHash('sha256')
  for (const [path, file] of items) {
    const contentHash = file ? createHash('sha256').update(await readFile(join(directory, path))).digest('hex') : null
    hash.update(JSON.stringify([path.split(sep).join('/'), contentHash]))
  }
  return hash.digest('hex')
}

export async function hasEditedCreativeSkill(editableDir: string, name: string): Promise<boolean> {
  const directory = join(editableDir, name)
  if (!(await statIfPresent(directory))?.isDirectory()
    || !(await statIfPresent(join(directory, 'SKILL.md')))?.isFile()) return false
  const marker = join(directory, SNAPSHOT_FILE)
  if (!(await statIfPresent(marker))?.isFile()) return true
  return await packageDigest(directory) !== (await readFile(marker, 'utf8')).trim()
}

async function syncCreativeSkill(templatesDir: string, editableDir: string, name: string) {
  const source = join(templatesDir, name)
  const destination = join(editableDir, name)
  const existing = await statIfPresent(destination)
  const digest = await packageDigest(source)
  if (!digest) throw new Error('Creative skill template must contain regular files')
  let previousDigest: string | undefined
  if (existing) {
    if (!existing.isDirectory()) return
    const marker = join(destination, SNAPSHOT_FILE)
    if (!(await statIfPresent(marker))?.isFile()) return
    previousDigest = (await readFile(marker, 'utf8')).trim()
    if (previousDigest === digest || await packageDigest(destination) !== previousDigest) return
  }

  const work = await mkdtemp(join(editableDir, '.dreamhorse-sync-'))
  const staged = join(work, 'next')
  const previous = join(work, 'previous')
  let restorePrevious = false
  try {
    await cp(source, staged, { recursive: true })
    await writeFile(join(staged, SNAPSHOT_FILE), digest + '\n')
    if (existing) {
      await rename(destination, previous)
      restorePrevious = true
      // Check again after the move in case an editor saved while this update was staged.
      if (await packageDigest(previous) !== previousDigest) return
    }
    await rename(staged, destination)
    restorePrevious = false
  } finally {
    if (restorePrevious) await rename(previous, destination)
    await rm(work, { recursive: true, force: true })
  }
}

/** Install bundled templates and refresh only packages that still match their last bundled snapshot. */
export async function syncCreativeSkills(templatesDir: string, editableDir: string): Promise<void> {
  const horseDir = dirname(editableDir)
  await mkdir(horseDir, { recursive: true })
  if (!(await lstat(horseDir)).isDirectory()) throw new Error('DreamHorse skill parent must be a directory')
  await mkdir(editableDir, { recursive: true })
  if (!(await lstat(editableDir)).isDirectory()) throw new Error('DreamHorse skills must use a local directory')

  for (const entry of await readdir(templatesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    try {
      await syncCreativeSkill(templatesDir, editableDir, entry.name)
    } catch (error) {
      console.warn('[desktop] Unable to refresh creative skill:', entry.name, error)
    }
  }
}
