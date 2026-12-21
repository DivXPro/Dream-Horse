import type { InteractionViewport } from '@dreamloom/wrangler/web'

export function resizeCanvas(
  canvas: HTMLCanvasElement,
  { width, height, pixelRatio }: InteractionViewport,
): boolean {
  const physicalWidth = Math.max(1, Math.round(width * pixelRatio))
  const physicalHeight = Math.max(1, Math.round(height * pixelRatio))
  const widthChanged = canvas.width !== physicalWidth
  const heightChanged = canvas.height !== physicalHeight
  if (widthChanged) canvas.width = physicalWidth
  if (heightChanged) canvas.height = physicalHeight
  return widthChanged || heightChanged
}
