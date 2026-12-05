import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const archiveName = 'forma-3d-0.4.5.tgz'
const archiveUrl = `https://registry.npmjs.org/forma-3d/-/${archiveName}`
const archiveDigest = 'K4qMpTNS9VO/uPjDF1jLlk/D22ru4sFW1v0Jpt5Zx3dLZ8TxLXSEtuqwOz7OWpZ67fKGBkjBdXXNDKC2BlyjIw=='
const maxArchiveBytes = 8 * 1024 * 1024
const pendingDownloads = new Map<string, Promise<Buffer>>()

function isVerified(bytes: Buffer) {
  return bytes.length <= maxArchiveBytes && createHash('sha512').update(bytes).digest('base64') === archiveDigest
}

async function downloadArchive() {
  const response = await fetch(archiveUrl, {
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok || !response.body) throw new Error(`npm responded with HTTP ${response.status}.`)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxArchiveBytes) throw new Error('The package exceeds its download size limit.')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  const bytes = Buffer.concat(chunks, length)
  if (!isVerified(bytes)) throw new Error('The npm package failed its integrity check.')
  return bytes
}

async function readOrDownload(profile: string, path: string) {
  const existing = await readFile(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (existing && isVerified(existing)) return existing

  let bytes: Buffer
  try {
    bytes = await downloadArchive()
  } catch (error) {
    const details = error instanceof Error ? ` ${error.message}` : ''
    throw new Error(`Could not download Forma 0.4.5 from the official npm registry.${details}`)
  }

  const temporary = `${path}.${randomUUID()}.tmp`
  await mkdir(join(profile, 'forma'), { recursive: true })
  try {
    await writeFile(temporary, bytes, { flag: 'wx' })
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
  return bytes
}

export function loadFormaPackage(profile: string): Promise<Buffer> {
  const path = join(profile, 'forma', archiveName)
  const pending = pendingDownloads.get(path)
  if (pending) return pending
  const download = readOrDownload(profile, path).finally(() => pendingDownloads.delete(path))
  pendingDownloads.set(path, download)
  return download
}
