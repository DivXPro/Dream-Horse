import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { extractPdfText, runTesseract } from '../src/agent/attachments/pdf.js'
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
