import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { checkForReleaseUpdate, downloadReleaseInstaller } from '../src/release-update.js'

vi.mock('electron', () => ({ net: { fetch: (url: string, init?: RequestInit) => fetch(url, init) } }))

const bytes = new TextEncoder().encode('installer')
const sha256 = createHash('sha256').update(bytes).digest('hex')
const name = 'DreamHorse-0.2.10-mac-arm64.zip'
const url = `https://github.com/DivXPro/Dream-Horse/releases/download/v0.2.10/${name}`
const asset = { name, state: 'uploaded', size: bytes.length, digest: `sha256:${sha256}`, browser_download_url: url }
const release = { tag_name: 'v0.2.10', draft: false, prerelease: false, assets: [asset] }

afterEach(() => vi.unstubAllGlobals())

test('selects the matching newer installer and digest from the public release', async () => {
  const fetch = vi.fn(() => Promise.resolve(Response.json(release)))
  vi.stubGlobal('fetch', fetch)
  await expect(checkForReleaseUpdate('0.2.9', 'darwin', 'arm64')).resolves.toEqual({
    status: 'available',
    installer: { version: '0.2.10', name, url, size: bytes.length, sha256 },
  })
  expect(fetch).toHaveBeenCalledWith(
    'https://api.github.com/repos/DivXPro/Dream-Horse/releases/latest',
    expect.objectContaining({
      cache: 'no-cache',
      headers: expect.objectContaining({ 'User-Agent': 'DreamHorse/0.2.9' }),
    }),
  )
  await expect(checkForReleaseUpdate('0.2.10', 'darwin', 'arm64')).resolves.toEqual({ status: 'current' })
  await expect(checkForReleaseUpdate('0.3.0', 'darwin', 'arm64')).resolves.toEqual({ status: 'current' })
  await expect(checkForReleaseUpdate('0.2.9', 'darwin', 'x64')).resolves.toEqual({ status: 'unavailable' })
})

test.each([
  { ...release, draft: true },
  { ...release, prerelease: true },
  { ...release, tag_name: 'v0.2.10-beta.1' },
  { ...release, assets: [{ ...asset, digest: null }] },
  { ...release, assets: [{ ...asset, browser_download_url: 'https://example.org/update.zip' }] },
  { ...release, assets: [{ ...asset, name: 'DreamHorse-0.2.10-mac-arm64.dmg' }] },
])('ignores releases that lack a matching trusted installer ($tag_name)', async (value) => {
  vi.stubGlobal('fetch', async () => Response.json(value))
  await expect(checkForReleaseUpdate('0.2.9', 'darwin', 'arm64')).resolves.toEqual({ status: 'unavailable' })
})

test('streams download progress, verifies SHA-256 and cleans up a corrupt installer', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'dreamhorse-update-test-'))
  const candidate = { version: '0.2.10', name, url, size: bytes.length, sha256 }
  const progress = vi.fn()
  try {
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.slice(0, 4))
        controller.enqueue(bytes.slice(4))
        controller.close()
      },
    })))
    const file = await downloadReleaseInstaller(candidate, parent, progress)
    expect(await readFile(file)).toEqual(Buffer.from(bytes))
    expect(progress.mock.calls).toEqual([[44], [99]])

    const before = await readdir(parent)
    vi.stubGlobal('fetch', async () => new Response('different'))
    await expect(downloadReleaseInstaller(candidate, parent, progress)).rejects.toThrow(/integrity/i)
    expect(await readdir(parent)).toEqual(before)
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
})
