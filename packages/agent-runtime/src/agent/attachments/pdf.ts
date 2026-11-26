import { createHash } from 'node:crypto'
import { on } from 'node:events'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { waitForOcrOperation } from './ocr/abort.js'
import { runOcrChain } from './ocr/chain.js'
import { DEFAULT_PDF_BUDGET_MS } from './ocr/manager.js'
import type { OcrManager } from './ocr/manager.js'
import { OcrEngineUnavailableError, OcrTimeoutError } from './ocr/types.js'
import type { OcrEngine } from './ocr/types.js'

const moduleUrl = (import.meta as { url?: string }).url

export function resolvePdfjsRoot(cjsFilename?: string): string {
  const baseUrl = cjsFilename ? pathToFileURL(cjsFilename) : moduleUrl ?? pathToFileURL(__filename)
  const require = createRequire(baseUrl)
  return join(dirname(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')), '../..')
}

function pdfWorkerFilename(): string {
  const filename = moduleUrl
    ? fileURLToPath(new URL('./pdf-worker.cjs', moduleUrl))
    : join(__dirname, 'pdf-worker.cjs')
  return filename.replace(/([\\/])app\.asar(?=[\\/])/, '$1app.asar.unpacked')
}

export const OCR_PAGE_CHUNK_SIZE = 8

export type PdfProgress =
  | { stage: 'reading' }
  | { stage: 'recognizing'; firstPage: number; lastPage: number; totalPages: number }
  | { stage: 'complete' }

export type ExtractedPdfText = { text: string; failedPages: number[] }

export type PdfExtractOptions = {
  engines?: OcrEngine[]
  ocr?: OcrManager
  signal?: AbortSignal
  onProgress?: (progress: PdfProgress) => void
}

type WorkerReply =
  | { type: 'document'; numPages: number; text: string | null }
  | { type: 'pages'; pages: { pageNumber: number; png: Uint8Array }[] }
  | { type: 'error'; message: string }

const textCache = new Map<string, { ocr: OcrManager | undefined; result: ExtractedPdfText }>()
let activeJob: Promise<void> | undefined

async function runPdfJob<Result>(signal: AbortSignal, run: () => Promise<Result>): Promise<Result> {
  while (activeJob) await waitForOcrOperation(activeJob, signal)
  signal.throwIfAborted()
  let release!: () => void
  activeJob = new Promise<void>((resolve) => { release = resolve })
  try {
    return await run()
  } finally {
    activeJob = undefined
    release()
  }
}

async function extractUncached(
  data: Buffer,
  options: PdfExtractOptions,
  signal: AbortSignal,
  budget: AbortSignal,
): Promise<ExtractedPdfText> {
  const filename = pdfWorkerFilename()
  const bytes = Uint8Array.from(data)
  const worker = new Worker(filename, {
    execArgv: [],
    workerData: { bytes, pdfjsRoot: resolvePdfjsRoot(filename) },
    transferList: [bytes.buffer],
  })
  const replies = on(worker, 'message', { close: ['exit'] })
  const receive = async (): Promise<Exclude<WorkerReply, { type: 'error' }>> => {
    const event = await waitForOcrOperation(replies.next(), signal)
    if (event.done) throw new Error('PDF worker exited before returning a result')
    const reply = event.value[0] as WorkerReply
    if (reply.type === 'error') throw new Error(reply.message)
    return reply
  }

  let numPages = 0
  const texts = new Map<number, string>()
  try {
    const document = await receive()
    if (document.type !== 'document') throw new Error('Invalid PDF worker response')
    if (document.text !== null) return { text: document.text, failedPages: [] }
    numPages = document.numPages

    const engines = options.engines ?? (options.ocr ? await waitForOcrOperation(options.ocr.engines(signal), signal) : [])
    if (engines.length === 0) throw new OcrEngineUnavailableError('no OCR engine produced text')

    for (let firstPage = 1; firstPage <= numPages; firstPage += OCR_PAGE_CHUNK_SIZE) {
      signal.throwIfAborted()
      const lastPage = Math.min(firstPage + OCR_PAGE_CHUNK_SIZE - 1, numPages)
      options.onProgress?.({ stage: 'recognizing', firstPage, lastPage, totalPages: numPages })
      worker.postMessage({ firstPage, lastPage })
      const rendered = await receive()
      if (rendered.type !== 'pages') throw new Error('Invalid PDF worker response')
      if (rendered.pages.length === 0) continue
      const pages = rendered.pages.map(({ pageNumber, png }) => ({
        pageNumber,
        png: Buffer.from(png.buffer, png.byteOffset, png.byteLength),
      }))
      try {
        const result = await runOcrChain(engines, pages, { signal })
        for (const [pageNumber, text] of result.texts) texts.set(pageNumber, text)
      } catch (error) {
        if (!(error instanceof OcrEngineUnavailableError)) throw error
      }
    }
  } catch (error) {
    if (!budget.aborted || options.signal?.aborted || texts.size === 0) throw error
  } finally {
    await worker.terminate()
    await replies.return?.()
  }

  if (texts.size === 0) throw new OcrEngineUnavailableError('no OCR engine produced text')
  const pages = Array.from({ length: numPages }, (_, index) => index + 1)
  return {
    text: pages.map((pageNumber) => texts.get(pageNumber) ?? '').join('\n\n').trim(),
    failedPages: pages.filter((pageNumber) => !texts.has(pageNumber)),
  }
}

export async function extractPdfText(data: Buffer, options: PdfExtractOptions = {}): Promise<ExtractedPdfText> {
  options.signal?.throwIfAborted()
  const budgetMs = options.ocr?.budgetMs ?? DEFAULT_PDF_BUDGET_MS
  if (budgetMs <= 0) throw new OcrTimeoutError()
  const budget = AbortSignal.timeout(Math.min(budgetMs, 2_147_483_647))
  const signal = options.signal ? AbortSignal.any([options.signal, budget]) : budget

  const key = options.engines === undefined ? createHash('sha256').update(data).digest('hex') : undefined
  const cached = key === undefined ? undefined : textCache.get(key)
  if (cached && cached.ocr === options.ocr) return cached.result

  try {
    return await runPdfJob(signal, async () => {
      const cached = key === undefined ? undefined : textCache.get(key)
      if (cached && cached.ocr === options.ocr) return cached.result
      options.onProgress?.({ stage: 'reading' })
      try {
        const result = await extractUncached(data, options, signal, budget)
        options.signal?.throwIfAborted()
        if (key !== undefined && !budget.aborted) {
          if (textCache.size >= 4) textCache.delete(textCache.keys().next().value!)
          textCache.set(key, { ocr: options.ocr, result })
        }
        return result
      } finally {
        options.onProgress?.({ stage: 'complete' })
      }
    })
  } catch (error) {
    options.signal?.throwIfAborted()
    if (budget.aborted) throw new OcrTimeoutError()
    throw error
  }
}
