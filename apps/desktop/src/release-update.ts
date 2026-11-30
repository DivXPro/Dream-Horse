import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'
import { net } from 'electron'

const repository = 'DivXPro/Dream-Horse'
const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

type GitHubRelease = {
  tag_name?: string
  draft?: boolean
  prerelease?: boolean
  assets?: {
    name: string
    state: string
    size: number
    digest: string | null
    browser_download_url: string
  }[]
}

export type ReleaseInstaller = {
  version: string
  name: string
  url: string
  size: number
  sha256: string
}

export type ReleaseUpdateCheck =
  | { status: 'current' | 'unavailable' }
  | { status: 'available'; installer: ReleaseInstaller }

export async function checkForReleaseUpdate(
  currentVersion: string,
  platform = process.platform,
  arch = process.arch,
): Promise<ReleaseUpdateCheck> {
  const suffix = platform === 'darwin' && (arch === 'arm64' || arch === 'x64')
    ? `mac-${arch}.dmg`
    : platform === 'win32' && arch === 'x64' ? 'win-x64.exe' : null
  if (!suffix || !stableVersion.test(currentVersion)) return { status: 'unavailable' }

  const response = await net.fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
    cache: 'no-cache',
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': `DreamHorse/${currentVersion}`,
    },
    credentials: 'omit',
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new Error(`GitHub release check failed (HTTP ${response.status})`)

  const release = await response.json() as GitHubRelease | null
  const tag = release?.tag_name
  if (!release || !tag?.startsWith('v') || release.draft || release.prerelease) return { status: 'unavailable' }
  const version = tag.slice(1)
  if (!stableVersion.test(version)) return { status: 'unavailable' }
  if (version.localeCompare(currentVersion, 'en', { numeric: true }) <= 0) return { status: 'current' }

  const name = `DreamHorse-${version}-${suffix}`
  const url = `https://github.com/${repository}/releases/download/${tag}/${name}`
  const asset = release.assets?.find((file) => file.name === name && file.state === 'uploaded')
  if (!asset || asset.browser_download_url !== url || !Number.isSafeInteger(asset.size) || asset.size <= 0) {
    return { status: 'unavailable' }
  }
  const sha256 = /^sha256:([a-f0-9]{64})$/.exec(asset.digest ?? '')?.[1]
  if (!sha256) return { status: 'unavailable' }
  return { status: 'available', installer: { version, name, url, size: asset.size, sha256 } }
}

export async function downloadReleaseInstaller(
  installer: ReleaseInstaller,
  temp: string,
  onProgress: (percent: number) => void,
): Promise<string> {
  const directory = await mkdtemp(join(temp, 'dreamhorse-update-'))
  const path = join(directory, installer.name)
  const abort = new AbortController()
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(30 * 60_000)])
  try {
    const response = await net.fetch(installer.url, { credentials: 'omit', signal })
    if (!response.ok || !response.body) throw new Error(`Installer download failed (HTTP ${response.status})`)

    const hash = createHash('sha256')
    let received = 0
    let percent = 0
    await pipeline(
      Readable.fromWeb(response.body as ReadableStream<Uint8Array>),
      new Transform({
        transform(chunk: Buffer, _encoding, done) {
          received += chunk.length
          if (received > installer.size) {
            done(new Error('Installer size exceeds its expected size'))
            return
          }
          hash.update(chunk)
          const next = Math.min(99, Math.floor(received / installer.size * 100))
          if (next > percent) {
            percent = next
            onProgress(percent)
          }
          done(null, chunk)
        },
      }),
      createWriteStream(path, { flags: 'wx', mode: 0o600 }),
      { signal },
    )
    if (received !== installer.size || hash.digest('hex') !== installer.sha256) {
      throw new Error('Installer integrity check failed')
    }
    return path
  } catch (error) {
    abort.abort()
    await rm(directory, { recursive: true, force: true })
    throw error
  }
}
