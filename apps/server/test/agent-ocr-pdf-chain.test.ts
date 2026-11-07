import { expect, test } from 'vitest'
import { extractPdfText, OCR_PAGE_CHUNK_SIZE } from '../src/agent/attachments/pdf.js'
import type { OcrEngine, OcrPage } from '../src/agent/attachments/ocr/types.js'
import { pdfPages, pdfWithText } from './fixtures/pdf.js'

function echoEngine(id: OcrEngine['id'], text: (page: number) => string | null): OcrEngine {
  return { id, async recognize(pages: OcrPage[]) { return pages.map((p) => text(p.pageNumber)) } }
}

test('returns the text layer without invoking OCR', async () => {
  const engine = echoEngine('vision', () => 'SHOULD NOT RUN')
  const result = await extractPdfText(pdfWithText('Titanic by James Cameron'), { engines: [engine] })
  expect(result.text).toContain('Titanic')
  expect(result.failedPages).toEqual([])
})

test('falls back to the chain for a scanned PDF and reports failed pages', async () => {
  const engine = echoEngine('vision', (page) => (page === 1 ? 'SCENE 1' : null))
  const result = await extractPdfText(pdfPages(['', '']), { engines: [engine] })
  expect(result.text).toContain('SCENE 1')
  expect(result.failedPages).toEqual([2])
})

test('accepts an empty page as success and does not fail the document', async () => {
  const engine = echoEngine('vision', (page) => (page === 2 ? '' : `page ${page}`))
  const result = await extractPdfText(pdfPages(['', '']), { engines: [engine] })
  expect(result.failedPages).toEqual([])
  expect(result.text).toContain('page 1')
})

test('throws when every page fails on every engine', async () => {
  const engine = echoEngine('vision', () => null)
  await expect(extractPdfText(pdfPages(['', '']), { engines: [engine] }))
    .rejects.toMatchObject({ name: 'OcrEngineUnavailableError' })
})

test('exposes a bounded chunk size for rendering', () => {
  expect(OCR_PAGE_CHUNK_SIZE).toBeGreaterThanOrEqual(4)
  expect(OCR_PAGE_CHUNK_SIZE).toBeLessThanOrEqual(16)
})
