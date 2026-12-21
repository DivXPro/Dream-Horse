const { on } = require('node:events')
const { join, sep } = require('node:path')
const { parentPort, workerData } = require('node:worker_threads')
const { createCanvas } = require('@napi-rs/canvas')

const MAX_PAGE_PIXELS = 4_000_000
const MAX_PAGE_EDGE = 4096

async function extractTextLayer(document) {
  const pages = []
  let textPages = 0
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber)
    try {
      const content = await page.getTextContent()
      let text = ''
      for (const item of content.items) {
        if ('str' in item) text += item.str + (item.hasEOL ? '\n' : ' ')
      }
      const trimmed = text.trim()
      if (trimmed.replace(/\s/g, '').length >= 20) textPages += 1
      pages.push(trimmed)
    } finally {
      page.cleanup()
    }
  }
  return textPages * 2 >= document.numPages ? pages.join('\n\n').trim() : null
}

async function renderPage(page) {
  const { width, height } = page.getViewport({ scale: 1 })
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('Invalid PDF page dimensions')
  }
  const scale = Math.min(2, Math.sqrt(MAX_PAGE_PIXELS / (width * height)), MAX_PAGE_EDGE / Math.max(width, height))
  const viewport = page.getViewport({ scale })
  const canvas = createCanvas(Math.max(1, Math.floor(viewport.width)), Math.max(1, Math.floor(viewport.height)))
  await page.render({ canvas, viewport, background: '#ffffff' }).promise
  return Uint8Array.from(canvas.toBuffer('image/png'))
}

async function renderPages(document, firstPage, lastPage) {
  const pages = []
  for (let pageNumber = firstPage; pageNumber <= lastPage; pageNumber += 1) {
    let page
    try {
      page = await document.getPage(pageNumber)
      pages.push({ pageNumber, png: await renderPage(page) })
    } catch (error) {
      console.error('[agent-ocr] failed to render PDF page', { pageNumber, error })
    } finally {
      page?.cleanup()
    }
  }
  await document.cleanup()
  parentPort.postMessage({ type: 'pages', pages }, pages.map(({ png }) => png.buffer))
}

async function run() {
  const { bytes, pdfjsRoot } = workerData
  const { getDocument } = require(join(pdfjsRoot, 'legacy', 'build', 'pdf.mjs'))
  const loading = getDocument({
    data: bytes,
    disableFontFace: true,
    standardFontDataUrl: `${join(pdfjsRoot, 'standard_fonts').replaceAll(sep, '/')}/`,
    wasmUrl: `${join(pdfjsRoot, 'wasm').replaceAll(sep, '/')}/`,
  })
  try {
    const document = await loading.promise
    const text = await extractTextLayer(document)
    const requests = text === null ? on(parentPort, 'message') : undefined
    parentPort.postMessage({ type: 'document', numPages: document.numPages, text })
    if (!requests) return
    for await (const [{ firstPage, lastPage }] of requests) {
      await renderPages(document, firstPage, lastPage)
    }
  } finally {
    await loading.destroy()
  }
}

run().catch((error) => {
  parentPort.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) })
})
