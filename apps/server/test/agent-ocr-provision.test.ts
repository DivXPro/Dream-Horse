import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import http from 'node:http'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { provisionTesseract, tempArchiveName } from '@dreamloom/agent-runtime/agent/attachments/ocr/provision'
import type { OcrConfig } from '@dreamloom/agent-runtime/agent/attachments/ocr/types'

let server: http.Server
let baseUrl: string
let artifact: Buffer
let sha256: string
let badArtifact: Buffer
let badSha256: string
let workDir: string

beforeAll(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'ocr-provision-'))
  const src = join(workDir, 'tesseract')
  mkdirSync(join(src, 'bin'), { recursive: true })
  mkdirSync(join(src, 'share', 'tessdata'), { recursive: true })
  writeFileSync(join(src, 'bin', 'tesseract'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  writeFileSync(join(src, 'share', 'tessdata', 'eng.traineddata'), 'x')
  execFileSync('tar', ['czf', join(workDir, 'asset.tar.gz'), '-C', src, 'bin', 'share'])
  artifact = readFileSync(join(workDir, 'asset.tar.gz'))
  sha256 = createHash('sha256').update(artifact).digest('hex')

  const badSrc = join(workDir, 'bad-tesseract')
  mkdirSync(join(badSrc, 'share', 'tessdata'), { recursive: true })
  writeFileSync(join(badSrc, 'share', 'tessdata', 'eng.traineddata'), 'x')
  execFileSync('tar', ['czf', join(workDir, 'bad.tar.gz'), '-C', badSrc, 'share'])
  badArtifact = readFileSync(join(workDir, 'bad.tar.gz'))
  badSha256 = createHash('sha256').update(badArtifact).digest('hex')

  const manifest = {
    version: '1',
    assets: {
      'test-arch': { url: '', sha256, format: 'tar.gz', bin: 'bin/tesseract', libDir: 'lib', tessdataDir: 'share/tessdata', languages: ['eng'] },
    },
  }
  server = http.createServer((req, res) => {
    if (req.url === '/manifest.json') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(manifest)) }
    else if (req.url === '/asset.tar.gz') { res.end(artifact) }
    else { res.statusCode = 404; res.end() }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (typeof address !== 'object' || address === null) throw new Error('no server address')
  baseUrl = `http://127.0.0.1:${address.port}`
  manifest.assets['test-arch']!.url = `${baseUrl}/asset.tar.gz`
})

afterAll(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); rmSync(workDir, { recursive: true, force: true }) })
afterEach(() => { for (const name of ['cache', 'cache-bad', 'cache-stale']) rmSync(join(workDir, name), { recursive: true, force: true }) })

function config(overrides: Partial<OcrConfig> = {}): OcrConfig {
  return {
    platform: 'test-arch' as never,
    arch: 'x64',
    autoInstall: true,
    cacheDir: join(workDir, 'cache'),
    manifestUrl: `${baseUrl}/manifest.json`,
    ...overrides,
  }
}

test('downloads, verifies and extracts the asset into the cache', async () => {
  const installed = await provisionTesseract(config())
  expect(installed).toMatchObject({ bin: join(workDir, 'cache', 'tesseract', '1', 'test-arch', 'bin', 'tesseract') })
  expect(existsSync(installed!.tessdataDir)).toBe(true)
  expect(installed!.languages).toEqual(['eng'])
})

test('reuses the cached install without fetching', async () => {
  const first = await provisionTesseract(config())
  const second = await provisionTesseract(config({ manifestUrl: 'http://127.0.0.1:1/never.json' }))
  expect(second).toEqual(first)
})

test('isolates cached installs by OCR_ASSET_VERSION', async () => {
  const first = await provisionTesseract(config())
  expect(first!.bin).toBe(join(workDir, 'cache', 'tesseract', '1', 'test-arch', 'bin', 'tesseract'))

  const second = await provisionTesseract(config({ assetVersion: '2' }))
  expect(second!.bin).toBe(join(workDir, 'cache', 'tesseract', '2', 'test-arch', 'bin', 'tesseract'))

  // 旧版本缓存仍然离线可用(不会因新版本安装而失效)。
  const offline = await provisionTesseract(config({ manifestUrl: 'http://127.0.0.1:1/never.json' }))
  expect(offline).toEqual(first)
})

test('takes over a stale provisioning lock instead of waiting forever', async () => {
  const cacheDir = join(workDir, 'cache-stale')
  const root = join(cacheDir, 'tesseract', '1')
  mkdirSync(root, { recursive: true })
  const lock = join(root, '.lock')
  writeFileSync(lock, '')
  const old = new Date(Date.now() - 10 * 60_000)
  utimesSync(lock, old, old)

  const installed = await provisionTesseract(config({ cacheDir, provisionWaitMs: 500 }))
  expect(installed!.bin).toBe(join(root, 'test-arch', 'bin', 'tesseract'))
})

test('rejects a SHA-256 mismatch and cleans the partial download', async () => {
  const cacheDir = join(workDir, 'cache-bad')
  const download = async (url: string) => Buffer.from(JSON.stringify({
    version: '1',
    assets: { 'test-arch': { url: `${baseUrl}/asset.tar.gz`, sha256: '0'.repeat(64), format: 'tar.gz', bin: 'bin/tesseract', tessdataDir: 'share/tessdata', languages: ['eng'] } },
  }))
  await expect(provisionTesseract(config({ cacheDir, download }))).rejects.toMatchObject({ name: 'OcrDownloadError' })
  expect(existsSync(cacheDir)).toBe(false)
})

test('returns null when auto install is off or the platform has no asset', async () => {
  expect(await provisionTesseract(config({ autoInstall: false }))).toBeNull()
  expect(await provisionTesseract(config({ platform: 'plan9' as never }))).toBeNull()
})

test('names the temp archive with an extension matching the asset format', () => {
  expect(tempArchiveName('zip', 'abc')).toBe('.tmp-abc.zip')
  expect(tempArchiveName('tar.gz', 'abc')).toBe('.tmp-abc.tar.gz')
})

test('rejects an archive missing the declared bin without poisoning the cache', async () => {
  const brokenDownload = async (url: string) => {
    if (url.endsWith('/manifest.json')) {
      return Buffer.from(JSON.stringify({
        version: '2',
        assets: { 'test-arch': { url: `${baseUrl}/bad.tar.gz`, sha256: badSha256, format: 'tar.gz', bin: 'bin/tesseract', tessdataDir: 'share/tessdata', languages: ['eng'] } },
      }))
    }
    return badArtifact
  }
  await expect(provisionTesseract(config({ assetVersion: '2', download: brokenDownload })))
    .rejects.toMatchObject({ name: 'OcrDownloadError' })
  expect(existsSync(join(workDir, 'cache'))).toBe(false)

  const fixedDownload = async (url: string) => {
    if (url.endsWith('/manifest.json')) {
      return Buffer.from(JSON.stringify({
        version: '2',
        assets: { 'test-arch': { url: `${baseUrl}/asset.tar.gz`, sha256, format: 'tar.gz', bin: 'bin/tesseract', tessdataDir: 'share/tessdata', languages: ['eng'] } },
      }))
    }
    return artifact
  }
  const installed = await provisionTesseract(config({ assetVersion: '2', download: fixedDownload }))
  expect(installed).toMatchObject({ bin: join(workDir, 'cache', 'tesseract', '2', 'test-arch', 'bin', 'tesseract') })
  expect(existsSync(installed!.bin)).toBe(true)
})
