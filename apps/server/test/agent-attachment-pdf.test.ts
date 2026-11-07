import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test, vi } from 'vitest'
import { extractPdfText, resolvePdfjsRoot, runTesseract } from '../src/agent/attachments/pdf.js'
import { pdfWithText } from './fixtures/pdf.js'

test('uses the text layer without invoking OCR', async () => {
  const recognizePage = vi.fn(async () => 'SHOULD NOT RUN')
  const text = await extractPdfText(pdfWithText('Titanic by James Cameron'), { recognizePage } as never)
  expect(text).toContain('Titanic')
  expect(recognizePage).not.toHaveBeenCalled()
})

test('falls back to page OCR when a scanned PDF has no usable text layer', async () => {
  const recognizePage = vi.fn(async () => 'SCENE 1\nINT. CABIN - NIGHT')
  const text = await extractPdfText(pdfWithText(''), { recognizePage } as never)
  expect(text).toContain('SCENE 1')
  expect(text).toContain('INT. CABIN - NIGHT')
  expect(recognizePage).toHaveBeenCalledWith(expect.objectContaining({ pageNumber: 1 }))
})

test('rejects OCR process failure without an unhandled stdin EPIPE', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pdf-ocr-failure-'))
  const command = join(dir, 'fail-ocr')
  const previous = process.env['TESSERACT_CMD']
  writeFileSync(command, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  process.env['TESSERACT_CMD'] = command
  try {
    await expect(runTesseract(Buffer.alloc(8 * 1024 * 1024, 1))).rejects.toThrow('tesseract exited with 1')
  } finally {
    if (previous === undefined) delete process.env['TESSERACT_CMD']
    else process.env['TESSERACT_CMD'] = previous
    rmSync(dir, { recursive: true, force: true })
  }
})

test('resolves the pdfjs root via import.meta.url under ESM', () => {
  const root = resolvePdfjsRoot()
  expect(existsSync(join(root, 'standard_fonts'))).toBe(true)
  expect(existsSync(join(root, 'wasm'))).toBe(true)
})

test('resolves the pdfjs root from the bundled CJS main.cjs location', () => {
  // 模拟 esbuild CJS bundle 场景:import.meta.url 为 undefined,以 bundle 的
  // __filename(apps/desktop/dist/main.cjs)为基准解析 pdfjs-dist。
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..')
  const bundlePath = join(repoRoot, 'apps/desktop/dist/main.cjs')
  const root = resolvePdfjsRoot(bundlePath)
  expect(existsSync(join(root, 'standard_fonts'))).toBe(true)
  expect(existsSync(join(root, 'wasm'))).toBe(true)
})
