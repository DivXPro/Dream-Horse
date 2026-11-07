import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createCanvas } from '@napi-rs/canvas'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { PDFPageProxy } from 'pdfjs-dist'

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
const textCache = new Map<string, Promise<string>>()

export type PdfOcrOptions = {
  recognizePage?: (input: { pageNumber: number; page: PDFPageProxy }) => Promise<string>
}

export function runTesseract(png: Buffer): Promise<string> {
  const command = process.env['TESSERACT_CMD'] ?? 'tesseract'
  const language = process.env['TESSERACT_LANG'] ?? 'eng'
  return new Promise((resolve, reject) => {
    const child = spawn(command, ['stdin', 'stdout', '-l', language], { timeout: 30000 })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { stdout += chunk })
    child.stderr.on('data', (chunk: string) => { stderr += chunk })
    child.on('error', reject)
    child.stdin.on('error', () => {})
    child.on('close', (code) => {
      if (code === 0) resolve(stdout.trim())
      else reject(new Error(`tesseract exited with ${code}: ${stderr.trim()}`))
    })
    child.stdin.end(png)
  })
}

async function recognizePage({ page }: { pageNumber: number; page: PDFPageProxy }): Promise<string> {
  const viewport = page.getViewport({ scale: 2 })
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvas: canvas as never, viewport, background: '#ffffff' }).promise
  return runTesseract(canvas.toBuffer('image/png'))
}

async function extractUncached(data: Buffer, options: PdfOcrOptions): Promise<string> {
  const configuredBudget = Number(process.env['PDF_OCR_TIMEOUT_MS'] ?? 300000)
  const deadline = Date.now() + (Number.isFinite(configuredBudget) && configuredBudget > 0 ? configuredBudget : 300000)
  const loadingTask = getDocument({ data: new Uint8Array(data), disableFontFace: true, ...pdfjsAssetUrls() })
  const document = await loadingTask.promise
  try {
    const pages: string[] = []
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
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
    if (textPages * 2 >= document.numPages) return `${pages.join('\n\n')}\n`
    const recognize = options.recognizePage ?? recognizePage
    const ocrPages: string[] = []
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      if (Date.now() >= deadline) throw new Error(`PDF OCR exceeded ${configuredBudget}ms`)
      const page = await document.getPage(pageNumber)
      ocrPages.push(await recognize({ pageNumber, page }))
    }
    return `${ocrPages.join('\n\n')}\n`
  } finally {
    await loadingTask.destroy()
  }
}

export async function extractPdfText(data: Buffer, options: PdfOcrOptions = {}): Promise<string> {
  if (options.recognizePage) return extractUncached(data, options)
  const key = createHash('sha256').update(data).digest('hex')
  const cached = textCache.get(key)
  if (cached) return cached
  const pending = extractUncached(data, options)
  if (textCache.size >= 4) textCache.delete(textCache.keys().next().value!)
  textCache.set(key, pending)
  try {
    return await pending
  } catch (error) {
    textCache.delete(key)
    throw error
  }
}
