import type { FilmInteractionPlacement } from './manifest.js'

type Rect = { x: number; y: number; width: number; height: number }

export function getInteractionPlacementRect(bounds: Rect, { anchor, offsetX, offsetY, size }: FilmInteractionPlacement): Rect {
  const horizontal = anchor.endsWith('-left') ? 0 : anchor.endsWith('-right') ? 1 : 0.5
  const vertical = anchor.startsWith('top-') ? 0 : anchor.startsWith('bottom-') ? 1 : 0.5
  const width = bounds.width * size / 100
  const height = bounds.height * size / 100
  const availableX = bounds.width - width
  const availableY = bounds.height - height
  return {
    x: bounds.x + Math.max(0, Math.min(availableX, availableX * horizontal + bounds.width * offsetX / 100)),
    y: bounds.y + Math.max(0, Math.min(availableY, availableY * vertical + bounds.height * offsetY / 100)),
    width,
    height,
  }
}
