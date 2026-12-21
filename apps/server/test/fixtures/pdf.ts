export function pdfPages(texts: string[], { width = 612, height = 792 } = {}): Buffer {
  const fontId = 3
  const objects: string[] = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  const pageIds: number[] = []
  for (const text of texts) {
    const escaped = text.replace(/([\\()])/g, '\\$1')
    const stream = `BT /F1 18 Tf 72 720 Td (${escaped}) Tj ET`
    const pageId = objects.length + 1
    const contentId = pageId + 1
    pageIds.push(pageId)
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    )
    objects.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`)
  }
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${texts.length} >>`

  let source = '%PDF-1.4\n'
  const offsets: number[] = []
  for (const [index, body] of objects.entries()) {
    offsets.push(Buffer.byteLength(source, 'latin1'))
    source += `${index + 1} 0 obj\n${body}\nendobj\n`
  }
  const xrefOffset = Buffer.byteLength(source, 'latin1')
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  source += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  source += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(source, 'latin1')
}

export function pdfWithText(text: string): Buffer {
  return pdfPages([text])
}

/** 生成 `pageCount` 页全空文本的「扫描版」PDF(测试 OCR 链路与分块边界)。 */
export function scannedPdf(pageCount: number): Buffer {
  return pdfPages(Array.from({ length: pageCount }, () => ''))
}
