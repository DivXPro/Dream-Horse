import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { OcrManager } from '../src/agent/attachments/ocr/manager.js'
import type { OcrConfig } from '../src/agent/attachments/ocr/types.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function baseConfig(overrides: Partial<OcrConfig> = {}): OcrConfig {
  const dir = mkdtempSync(join(tmpdir(), 'ocr-manager-')); dirs.push(dir)
  return { platform: 'linux', arch: 'x64', autoInstall: false, cacheDir: dir, ...overrides }
}

test('prefers the Vision helper on darwin when it exists', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ocr-vision-')); dirs.push(dir)
  const helper = join(dir, 'vision-ocr'); writeFileSync(helper, '#!/bin/sh\necho vision\n', { mode: 0o755 })
  const manager = new OcrManager(baseConfig({
    platform: 'darwin',
    arch: 'arm64',
    visionCmd: helper,
    pathValue: '/nonexistent',
    discoveryCandidates: [],
  }))
  expect((await manager.engines()).map((e) => e.id)).toEqual(['vision'])
})

test('falls back to tesseract when the Vision helper is missing', async () => {
  const bin = join(mkdtempSync(join(tmpdir(), 'ocr-tesseract-')), 'tesseract')
  writeFileSync(bin, '#!/bin/sh\nprintf "  List of available languages (1):\\neng\\n"\n', { mode: 0o755 })
  const manager = new OcrManager(baseConfig({ platform: 'darwin', tesseractCmd: bin }))
  const engines = await manager.engines()
  expect(engines.map((e) => e.id)).toEqual(['tesseract'])
})

test('throws OCR_ENGINE_UNAVAILABLE when nothing is available', async () => {
  const manager = new OcrManager(baseConfig({ pathValue: '/nonexistent', discoveryCandidates: [] }))
  await expect(manager.engines()).rejects.toMatchObject({ name: 'OcrEngineUnavailableError' })
})

test('prefetch downloads once and is shared with later engine resolution', async () => {
  const download = vi.fn(async () => Buffer.from('{}'))
  const manager = new OcrManager(baseConfig({
    autoInstall: true,
    manifestUrl: 'http://x/manifest.json',
    download,
    pathValue: '/nonexistent',
    discoveryCandidates: [],
  }))
  manager.prefetch()
  await expect(manager.engines()).rejects.toMatchObject({ name: 'OcrEngineUnavailableError' })
})

test('preserves a real download failure instead of reporting no engine', async () => {
  const download = vi.fn(async () => { throw new Error('offline') })
  const manager = new OcrManager(baseConfig({
    autoInstall: true,
    manifestUrl: 'http://x/manifest.json',
    download,
    pathValue: '/nonexistent',
    discoveryCandidates: [],
  }))
  await expect(manager.engines()).rejects.toMatchObject({ name: 'OcrDownloadError' })
})

test('gives up waiting for a stuck download within the provision wait window', async () => {
  const download = () => new Promise<Buffer>(() => {})
  const manager = new OcrManager(baseConfig({
    autoInstall: true,
    manifestUrl: 'http://x/manifest.json',
    download,
    provisionWaitMs: 20,
    pathValue: '/nonexistent',
    discoveryCandidates: [],
  }))
  const started = Date.now()
  manager.prefetch()
  await expect(manager.engines()).rejects.toMatchObject({ name: 'OcrEngineUnavailableError' })
  expect(Date.now() - started).toBeLessThan(1000)
})

test('reports a missing language instead of silently using the wrong one', async () => {
  const bin = join(mkdtempSync(join(tmpdir(), 'ocr-tesseract-')), 'tesseract')
  writeFileSync(bin, '#!/bin/sh\nprintf "  List of available languages (1):\\neng\\n"\n', { mode: 0o755 })
  const manager = new OcrManager(baseConfig({ platform: 'darwin', tesseractCmd: bin, lang: 'chi_sim' }))
  await expect(manager.engines()).rejects.toMatchObject({ name: 'OcrLanguageMissingError' })
})
