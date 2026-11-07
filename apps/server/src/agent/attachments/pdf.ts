import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createCanvas } from '@napi-rs/canvas'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFPageProxy } from 'pdfjs-dist'
import { runOcrChain } from './ocr/chain.js'
import type { OcrManager } from './ocr/manager.js'
import { OcrEngineUnavailableError } from './ocr/types.js'
import type { OcrEngine, OcrPage } from './ocr/types.js'

// 惰性解析 pdfjs 资源路径:顶层 createRequire 会让桌面宿主在模块加载时就崩。
// ESM(tsx/vitest)下 import.meta.url 可用;esbuild CJS bundle 把 import.meta
// 编译成 {},url 为 undefined,此时退回 CJS 的 __filename(bundle 路径,从包根部
// 解析 pdfjs-dist——bundle 里 pdfjs-dist 是 external,走 node_modules 正常加载)。
export function resolvePdfjsRoot(cjsFilename?: string): string {
  const metaUrl = (import.meta as { url?: string }).url
  const baseUrl = metaUrl ?? pathToFileURL(cjsFilename ?? __filename).href
  const require = createRequire(baseUrl)
  return join(dirname(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')), '../..')
}

let cachedPdfjsAssetUrls: { standardFontDataUrl: string; wasmUrl: string } | null = null
function pdfjsAssetUrls(): { standardFontDataUrl: string; wasmUrl: string } {
  if (!cachedPdfjsAssetUrls) {
    const pdfjsRoot = resolvePdfjsRoot()
    cachedPdfjsAssetUrls = {
      standardFontDataUrl: `${join(pdfjsRoot, 'standard_fonts')}/`,
      wasmUrl: `${join(pdfjsRoot, 'wasm')}/`,
    }
  }
  return cachedPdfjsAssetUrls
}

/** 每次渲染并送检的页数上限:限制同时驻留内存的 PNG 数量。 */
export const OCR_PAGE_CHUNK_SIZE = 8

/** PDF 提取结果:合并后的文本,以及 OCR 链最终未能识别的页码(升序)。 */
export type ExtractedPdfText = { text: string; failedPages: number[] }

const textCache = new Map<string, Promise<ExtractedPdfText>>()

async function renderPagePng(page: PDFPageProxy, scale: number): Promise<Buffer> {
  const viewport = page.getViewport({ scale })
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvas: canvas as never, viewport, background: '#ffffff' }).promise
  return canvas.toBuffer('image/png')
}

/** 把指定页码渲染为 PNG;每次调用自行加载并释放 PDF 文档,仅保留本批次位图。 */
export async function renderPdfPages(data: Buffer, pages: number[], scale = 2): Promise<OcrPage[]> {
  const loadingTask = getDocument({
    data: new Uint8Array(data),
    disableFontFace: true,
    ...pdfjsAssetUrls(),
  })
  const document = await loadingTask.promise
  try {
    const rendered: OcrPage[] = []
    for (const pageNumber of pages) {
      const page = await document.getPage(pageNumber)
      rendered.push({ pageNumber, png: await renderPagePng(page, scale) })
    }
    return rendered
  } finally {
    await loadingTask.destroy()
  }
}

async function extractUncached(
  data: Buffer,
  options: { engines?: OcrEngine[] },
): Promise<ExtractedPdfText> {
  const loadingTask = getDocument({
    data: new Uint8Array(data),
    disableFontFace: true,
    ...pdfjsAssetUrls(),
  })
  const document = await loadingTask.promise
  let numPages: number
  try {
    numPages = document.numPages
    const pages: string[] = []
    for (let pageNumber = 1; pageNumber <= numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber)
      const content = await page.getTextContent()
      let text = ''
      for (const item of content.items) {
        if (!('str' in item)) continue
        text += item.str
        text += 'hasEOL' in item && item.hasEOL ? '\n' : ' '
      }
      pages.push(text.trim())
    }
    const textPages = pages.filter((page) => page.replace(/\s/g, '').length >= 20).length
    if (textPages * 2 >= numPages) return { text: pages.join('\n\n').trim(), failedPages: [] }
  } finally {
    await loadingTask.destroy()
  }

  const engines = options.engines ?? []
  if (engines.length === 0) throw new OcrEngineUnavailableError('no OCR engine produced text')

  const texts = new Map<number, string>()
  const failedPages: number[] = []
  for (let start = 1; start <= numPages; start += OCR_PAGE_CHUNK_SIZE) {
    const pageNumbers: number[] = []
    for (let pageNumber = start; pageNumber < Math.min(start + OCR_PAGE_CHUNK_SIZE, numPages + 1); pageNumber += 1) {
      pageNumbers.push(pageNumber)
    }
    const chunk = await renderPdfPages(data, pageNumbers)
    try {
      const result = await runOcrChain(engines, chunk)
      for (const [pageNumber, text] of result.texts) texts.set(pageNumber, text)
      failedPages.push(...result.failedPages)
    } catch (error) {
      // 单个分块全军覆没不代表整篇失败:记下本批页码,继续处理后续分块。
      if (!(error instanceof OcrEngineUnavailableError)) throw error
      failedPages.push(...pageNumbers)
    }
  }

  if (texts.size === 0) throw new OcrEngineUnavailableError('no OCR engine produced text')

  // 无文本(含识别失败)的页占位为空串,保证页序与页数不变。
  const joined = Array.from({ length: numPages }, (_, index) => texts.get(index + 1) ?? '')
  return { text: joined.join('\n\n').trim(), failedPages }
}

/** 显式 `engines` 是测试/上层注入;`ocr` 由 manager 统一调度。 */
export type PdfExtractOptions = { engines?: OcrEngine[]; ocr?: OcrManager }

/** 解析本次提取要用的引擎:注入优先,其次询问 manager;都没有则交给链报错。 */
async function resolveEngines(options: PdfExtractOptions): Promise<OcrEngine[] | undefined> {
  if (options.engines !== undefined) return options.engines
  if (options.ocr) return options.ocr.engines()
  return undefined
}

async function extractWithResolvedEngines(
  data: Buffer,
  options: PdfExtractOptions,
): Promise<ExtractedPdfText> {
  const engines = await resolveEngines(options)
  return extractUncached(data, engines !== undefined ? { engines } : {})
}

export async function extractPdfText(
  data: Buffer,
  options: PdfExtractOptions = {},
): Promise<ExtractedPdfText> {
  // 注入 engines(上层显式调度/测试)时绕过缓存,保证结果只取决于本次引擎。
  if (options.engines !== undefined) return extractUncached(data, { engines: options.engines })
  const key = createHash('sha256').update(data).digest('hex')
  const cached = textCache.get(key)
  if (cached) return cached
  const pending = extractWithResolvedEngines(data, options)
  if (textCache.size >= 4) textCache.delete(textCache.keys().next().value!)
  textCache.set(key, pending)
  try {
    return await pending
  } catch (error) {
    textCache.delete(key)
    throw error
  }
}
