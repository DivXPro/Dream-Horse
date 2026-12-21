import type { ProductionImageEditorImageLayer } from '@dreamloom/script-core'
import { normalizedEditorSize } from './image-editor.js'

function removeConnectedPixels(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  removal: NonNullable<ProductionImageEditorImageLayer['pixelRemovals']>[number],
) {
  const count = width * height
  const start = Math.min(height - 1, Math.max(0, Math.floor(removal.y * height))) * width
    + Math.min(width - 1, Math.max(0, Math.floor(removal.x * width)))
  if (pixels[start * 4 + 3] === 0) return
  const red = pixels[start * 4]!
  const green = pixels[start * 4 + 1]!
  const blue = pixels[start * 4 + 2]!
  const limit = (removal.tolerance / 100 * 255) ** 2 * 3
  const queue = new Int32Array(count)
  let end = 0
  const visit = (index: number) => {
    const offset = index * 4
    if (pixels[offset + 3] === 0) return
    const distance = (pixels[offset]! - red) ** 2 + (pixels[offset + 1]! - green) ** 2 + (pixels[offset + 2]! - blue) ** 2
    if (distance > limit) return
    pixels[offset + 3] = 0
    queue[end++] = index
  }
  visit(start)
  for (let cursor = 0; cursor < end; cursor += 1) {
    const index = queue[cursor]!
    if (index % width !== 0) visit(index - 1)
    if ((index + 1) % width !== 0) visit(index + 1)
    if (index >= width) visit(index - width)
    if (index + width < count) visit(index + width)
  }
}

export function renderEditorBitmap(
  image: HTMLImageElement,
  adjustments: ProductionImageEditorImageLayer['adjustments'],
  eraserStrokes: ProductionImageEditorImageLayer['eraserStrokes'],
  pixelRemovals: ProductionImageEditorImageLayer['pixelRemovals'],
): HTMLImageElement | HTMLCanvasElement {
  if (!adjustments && !eraserStrokes?.length && !pixelRemovals?.length) return image
  const { width, height } = normalizedEditorSize(image.naturalWidth, image.naturalHeight)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return image
  context.drawImage(image, 0, 0, width, height)
  const {
    exposure = 0, contrast = 0, highlights = 0, shadows = 0, saturation = 0,
    tint = 0, temperature = 0, filter, blur = 0, pixelSize = 1, keyColor, keyTolerance = 15,
  } = adjustments ?? {}
  if (pixelRemovals?.length || keyColor || highlights || shadows || tint || temperature || exposure || filter === 'emboss' || filter === 'posterize') {
    const bitmap = context.getImageData(0, 0, width, height)
    const { data } = bitmap
    for (const removal of pixelRemovals ?? []) removeConnectedPixels(data, width, height, removal)
    const key = keyColor ? Number.parseInt(keyColor.slice(1), 16) : null
    const limit = (keyTolerance / 100 * 255) ** 2 * 3
    const gain = 2 ** (exposure / 50)
    const original = filter === 'emboss' ? data.slice() : data
    for (let offset = 0; offset < data.length; offset += 4) {
      const red = original[offset]!
      const green = original[offset + 1]!
      const blue = original[offset + 2]!
      if (key !== null &&
        (red - (key >> 16 & 255)) ** 2 + (green - (key >> 8 & 255)) ** 2 + (blue - (key & 255)) ** 2 <= limit) {
        data[offset + 3] = 0
      }
      const luma = (red * 0.2126 + green * 0.7152 + blue * 0.0722) / 255
      const tone = highlights * luma ** 2 + shadows * (1 - luma) ** 2
      const colors = [red * gain + tone + temperature * 0.7 + tint * 0.35,
        green * gain + tone - tint * 0.7, blue * gain + tone - temperature * 0.7 + tint * 0.35]
      const previousRow = Math.max(0, offset - (width + ((offset / 4) % width ? 1 : 0)) * 4)
      for (let channel = 0; channel < 3; channel += 1) {
        const color = colors[channel]!
        data[offset + channel] = filter === 'emboss'
          ? 128 + original[offset + channel]! - original[previousRow + channel]!
          : filter === 'posterize' ? Math.round(color / 51) * 51 : color
      }
    }
    context.putImageData(bitmap, 0, 0)
  }
  if (blur || contrast || saturation || filter === 'grayscale' || filter === 'sepia' || filter === 'invert' || pixelSize > 1) {
    const output = document.createElement('canvas')
    output.width = width
    output.height = height
    const outputContext = output.getContext('2d')
    if (!outputContext) return canvas
    const tone = filter === 'grayscale' || filter === 'sepia' || filter === 'invert' ? `${filter}(1)` : ''
    if (pixelSize > 1) {
      const reduced = document.createElement('canvas')
      reduced.width = Math.ceil(width / pixelSize)
      reduced.height = Math.ceil(height / pixelSize)
      const reducedContext = reduced.getContext('2d')
      reducedContext?.drawImage(canvas, 0, 0, reduced.width, reduced.height)
      outputContext.imageSmoothingEnabled = false
      outputContext.filter = `contrast(${1 + contrast / 100}) saturate(${1 + saturation / 100}) blur(${blur}px) ${tone}`.trim()
      outputContext.drawImage(reduced, 0, 0, width, height)
    } else {
      outputContext.filter = `contrast(${1 + contrast / 100}) saturate(${1 + saturation / 100}) blur(${blur}px) ${tone}`.trim()
      outputContext.drawImage(canvas, 0, 0)
    }
    context.clearRect(0, 0, width, height)
    context.drawImage(output, 0, 0)
  }
  context.save()
  context.scale(width, height)
  context.globalCompositeOperation = 'destination-out'
  context.lineCap = 'round'
  context.lineJoin = 'round'
  for (const stroke of eraserStrokes ?? []) {
    const start = stroke.points[0]
    if (!start) continue
    context.beginPath()
    context.lineWidth = stroke.width
    context.moveTo(start.x, start.y)
    if (stroke.points.length === 1) context.lineTo(start.x + 0.00001, start.y)
    else for (const point of stroke.points.slice(1)) context.lineTo(point.x, point.y)
    context.stroke()
  }
  context.restore()
  return canvas
}
