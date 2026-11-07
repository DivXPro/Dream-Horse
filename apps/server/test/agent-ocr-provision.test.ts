import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import http from 'node:http'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { provisionTesseract } from '../src/agent/attachments/ocr/provision.js'
import type { OcrConfig } from '../src/agent/attachments/ocr/types.js'

let server: http.Server
let baseUrl: string
let artifact: Buffer
let sha256: string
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
afterEach(() => { for (const name of ['cache', 'cache-bad']) rmSync(join(workDir, name), { recursive: true, force: true }) })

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
