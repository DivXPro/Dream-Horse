import { expect, test } from 'vitest'
import { extractPdfText, OCR_PAGE_CHUNK_SIZE } from '@dreamloom/agent-runtime/agent/attachments/pdf'
import type { OcrManager } from '@dreamloom/agent-runtime/agent/attachments/ocr/manager'
import type { OcrEngine, OcrPage } from '@dreamloom/agent-runtime/agent/attachments/ocr/types'
import { pdfPages, pdfWithText, scannedPdf } from './fixtures/pdf.js'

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

test('returns partial text across a chunk boundary when one page fails', async () => {
  const engine = echoEngine('vision', (page) => (page === 9 ? null : `page ${page}`))
  const result = await extractPdfText(scannedPdf(10), { engines: [engine] })
  expect(result.text).toContain('page 1')
  expect(result.text).toContain('page 10')
  expect(result.failedPages).toEqual([9])
}, 20_000)

test('keeps later text after an earlier chunk fails completely', async () => {
  const engine = echoEngine('vision', (page) =>
    page > OCR_PAGE_CHUNK_SIZE ? `page ${page}` : null,
  )
  const result = await extractPdfText(scannedPdf(10), { engines: [engine] })
  expect(result.text).toContain('page 9')
  expect(result.text).toContain('page 10')
  expect(result.failedPages).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
}, 20_000)

test('stops rendering and marks pages failed once the PDF budget is exhausted', async () => {
  const engine = echoEngine('vision', (page) => `page ${page}`)
  const ocr = { engines: async () => [engine], budgetMs: -1 } as unknown as OcrManager
  await expect(extractPdfText(scannedPdf(10), { ocr }))
    .rejects.toMatchObject({ name: 'OcrEngineUnavailableError' })
}, 20_000)

test('exposes a bounded chunk size for rendering', () => {
  expect(OCR_PAGE_CHUNK_SIZE).toBeGreaterThanOrEqual(4)
  expect(OCR_PAGE_CHUNK_SIZE).toBeLessThanOrEqual(16)
})
