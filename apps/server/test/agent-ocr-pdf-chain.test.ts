import { setTimeout as delay } from 'node:timers/promises'
import { createCanvas } from '@napi-rs/canvas'
import { expect, test, vi } from 'vitest'
import { extractPdfText, OCR_PAGE_CHUNK_SIZE } from '@dreamloom/agent-runtime/agent/attachments/pdf'
import type { OcrManager } from '@dreamloom/agent-runtime/agent/attachments/ocr/manager'
import type { OcrEngine, OcrPage } from '@dreamloom/agent-runtime/agent/attachments/ocr/types'
import { pdfPages, pdfWithText, scannedPdf } from './fixtures/pdf.js'

function echoEngine(id: OcrEngine['id'], text: (page: number) => string | null): OcrEngine {
  return { id, async recognize(pages: OcrPage[]) { return pages.map((p) => text(p.pageNumber)) } }
}

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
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
    .rejects.toMatchObject({ name: 'OcrTimeoutError' })
}, 20_000)

test('exposes a bounded chunk size for rendering', () => {
  expect(OCR_PAGE_CHUNK_SIZE).toBeGreaterThanOrEqual(4)
  expect(OCR_PAGE_CHUNK_SIZE).toBeLessThanOrEqual(16)
})

test('bounds the number of pixels sent to OCR for an oversized page', async () => {
  let renderedPixels = 0
  const engine: OcrEngine = { id: 'vision', async recognize([page]) {
    renderedPixels = page!.png.readUInt32BE(16) * page!.png.readUInt32BE(20)
    return ['Oversized page']
  } }
  const result = await extractPdfText(pdfPages([''], { width: 2400, height: 2400 }), { engines: [engine] })
  expect(result.text).toBe('Oversized page')
  expect(renderedPixels).toBeGreaterThan(0)
  expect(renderedPixels).toBeLessThanOrEqual(4_000_000)
})

test('renders a scan without encoding PNGs on the host thread', async () => {
  const canvas = createCanvas(1, 1)
  const encode = vi.spyOn(Object.getPrototypeOf(canvas) as typeof canvas, 'toBuffer')
  try {
    const result = await extractPdfText(scannedPdf(1), { engines: [echoEngine('vision', () => 'Scan text')] })
    expect(result.text).toBe('Scan text')
    expect(encode).not.toHaveBeenCalled()
  } finally {
    encode.mockRestore()
  }
})

test('an aborted queued PDF settles while the active PDF still owns the worker slot', async () => {
  const entered = deferred()
  const release = deferred()
  const first = extractPdfText(scannedPdf(1), { engines: [{
    id: 'vision',
    async recognize() {
      entered.resolve()
      await release.promise
      return ['First scan']
    },
  }] })
  await entered.promise

  const controller = new AbortController()
  const recognize = vi.fn(async () => ['Queued scan'])
  const queued = extractPdfText(scannedPdf(1), { engines: [{ id: 'vision', recognize }], signal: controller.signal })
  try {
    controller.abort()
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' })
    expect(recognize).not.toHaveBeenCalled()
  } finally {
    release.resolve()
    await first
  }
})

test('the PDF budget cancels an OCR engine already in progress', async () => {
  let started = false
  const engine: OcrEngine = { id: 'vision', async recognize(_pages, signal?: AbortSignal) {
    started = true
    return delay(2_600, ['Too late'], { signal })
  } }
  const ocr = { engines: async () => [engine], budgetMs: 1_800 } as unknown as OcrManager
  await expect(extractPdfText(pdfPages([''], { width: 160, height: 160 }), { ocr }))
    .rejects.toMatchObject({ name: 'OcrTimeoutError' })
  expect(started).toBe(true)
})
