import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { ocrConfigFromEnv } from '@dreamloom/agent-runtime/agent/attachments/ocr/config'
import { OcrManager } from '@dreamloom/agent-runtime/agent/attachments/ocr/manager'
import type { OcrConfig } from '@dreamloom/agent-runtime/agent/attachments/ocr/types'
import { extractPdfText } from '@dreamloom/agent-runtime/agent/attachments/pdf'
import { pdfPages } from './fixtures/pdf.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function baseConfig(overrides: Partial<OcrConfig> = {}): OcrConfig {
  const dir = mkdtempSync(join(tmpdir(), 'ocr-manager-')); dirs.push(dir)
  return { platform: 'linux', arch: 'x64', autoInstall: false, cacheDir: dir, ...overrides }
}

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix)); dirs.push(dir)
  return dir
}

function writeExecutable(file: string, body: string): string {
  writeFileSync(file, body, { mode: 0o755 })
  chmodSync(file, 0o755)
  return file
}

/** 造一个已落盘的 tesseract 安装(与 provisioner 的缓存布局一致)。 */
function seedCachedInstall(
  cacheDir: string,
  assetKey: string,
  languages: string[],
  body = '#!/bin/sh\ncat >/dev/null\nprintf "recognized page\\n"\n',
  assetVersion = '1',
): string {
  const installDir = join(cacheDir, 'tesseract', assetVersion, assetKey)
  mkdirSync(join(installDir, 'bin'), { recursive: true })
  mkdirSync(join(installDir, 'share', 'tessdata'), { recursive: true })
  writeExecutable(join(installDir, 'bin', 'tesseract'), body)
  writeFileSync(
    join(installDir, '.ocr-install.json'),
    JSON.stringify({ bin: 'bin/tesseract', tessdataDir: 'share/tessdata', languages }),
    'utf8',
  )
  return installDir
}

test('uses the public OCR manifest for on-demand installation by default', () => {
  const config = ocrConfigFromEnv({ OCR_AUTO_INSTALL: '1' }, '/data')
  expect(config.manifestUrl).toBe(
    'https://github.com/DivXPro/Dream-Horse/releases/download/ocr-runtime-v1/manifest.json',
  )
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

test('maps an on-demand provisioning timeout to OCR_DOWNLOAD_FAILED', async () => {
  const download = () => new Promise<Buffer>(() => {})
  const manager = new OcrManager(baseConfig({
    autoInstall: true,
    manifestUrl: 'http://x/manifest.json',
    download,
    provisionWaitMs: 20,
    pathValue: '/nonexistent',
    discoveryCandidates: [],
  }))
  const error = await manager.engines().catch((value: unknown) => value)
  expect(error).toMatchObject({ name: 'OcrDownloadError' })
  expect((error as Error).message).toContain('timed out waiting for the OCR download')
})

test('exposes the configured PDF budget', () => {
  expect(new OcrManager(baseConfig({ pdfBudgetMs: 1234 })).budgetMs).toBe(1234)
  expect(new OcrManager(baseConfig()).budgetMs).toBe(300_000)
})

describe.skipIf(process.platform === 'win32')('manager with POSIX helper fixtures', () => {
  test('prefers the Vision helper on darwin when it exists', async () => {
    const dir = tempDir('ocr-vision-')
    const helper = writeExecutable(join(dir, 'vision-ocr'), '#!/bin/sh\necho vision\n')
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
    const bin = writeExecutable(
      join(tempDir('ocr-tesseract-'), 'tesseract'),
      '#!/bin/sh\nprintf "  List of available languages (1):\\neng\\n"\n',
    )
    const manager = new OcrManager(baseConfig({ platform: 'darwin', tesseractCmd: bin }))
    const engines = await manager.engines()
    expect(engines.map((e) => e.id)).toEqual(['tesseract'])
  })

  test('reports a missing language instead of silently using the wrong one', async () => {
    const bin = writeExecutable(
      join(tempDir('ocr-tesseract-'), 'tesseract'),
      '#!/bin/sh\nprintf "  List of available languages (1):\\neng\\n"\n',
    )
    const manager = new OcrManager(baseConfig({ platform: 'darwin', tesseractCmd: bin, lang: 'chi_sim' }))
    await expect(manager.engines()).rejects.toMatchObject({ name: 'OcrLanguageMissingError' })
  })

  test('appends a cached provisioned tesseract after a system engine and uses it on failure', async () => {
    const config = baseConfig({
      platform: 'darwin',
      arch: 'arm64',
      autoInstall: true,
      manifestUrl: 'http://127.0.0.1:1/manifest.json',
      download: async () => { throw new Error('offline') },
      pathValue: '/nonexistent',
      discoveryCandidates: [],
    })
    config.visionCmd = writeExecutable(
      join(tempDir('ocr-vision-'), 'vision-ocr'),
      '#!/bin/sh\ncat >/dev/null\nexit 2\n',
    )
    seedCachedInstall(config.cacheDir, 'darwin-arm64', ['eng'])

    const manager = new OcrManager(config)
    expect((await manager.engines()).map((e) => e.id)).toEqual(['vision', 'tesseract'])

    // 系统引擎每页返回 null 时,链尾的 tesseract 必须接管并产出文本。
    const result = await extractPdfText(pdfPages(['', '']), { ocr: manager })
    expect(result.text).toContain('recognized page')
    expect(result.failedPages).toEqual([])
  })

  test('turns a provisioned install into an engine shared by a second call', async () => {
    const work = tempDir('ocr-manager-provision-')
    const src = join(work, 'src')
    mkdirSync(join(src, 'bin'), { recursive: true })
    mkdirSync(join(src, 'share', 'tessdata'), { recursive: true })
    writeExecutable(join(src, 'bin', 'tesseract'), '#!/bin/sh\nexit 0\n')
    writeFileSync(join(src, 'share', 'tessdata', 'eng.traineddata'), 'x')
    execFileSync('tar', ['czf', join(work, 'asset.tar.gz'), '-C', src, 'bin', 'share'])
    const artifact = readFileSync(join(work, 'asset.tar.gz'))
    const sha256 = createHash('sha256').update(artifact).digest('hex')

    const manifest = {
      version: '1',
      assets: {
        'linux-x64': {
          url: 'https://example.test/asset.tar.gz',
          sha256,
          format: 'tar.gz',
          bin: 'bin/tesseract',
          tessdataDir: 'share/tessdata',
          languages: ['eng'],
        },
      },
    }
    const download = vi.fn(async (url: string) =>
      url.endsWith('/manifest.json')
        ? Buffer.from(JSON.stringify(manifest))
        : artifact,
    )
    const manager = new OcrManager(baseConfig({
      autoInstall: true,
      manifestUrl: 'https://example.test/manifest.json',
      download,
      provisionWaitMs: 5_000,
      pathValue: '/nonexistent',
      discoveryCandidates: [],
    }))

    expect((await manager.engines()).map((e) => e.id)).toEqual(['tesseract'])
    expect((await manager.engines()).map((e) => e.id)).toEqual(['tesseract'])
    expect(download).toHaveBeenCalledTimes(2)
  })
})
