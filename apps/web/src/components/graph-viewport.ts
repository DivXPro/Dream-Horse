/**
 * Viewport math for the relation graph's pan/zoom. Pure functions over the
 * SVG viewBox window — the component owns screen↔SVG coordinate conversion
 * (getScreenCTM), this module owns the testable arithmetic.
 */

export type ViewBox = { x: number; y: number; width: number; height: number }

export type Point = { x: number; y: number }

/** Zoom bounds, expressed as the viewBox width (canvas is 800×600). */
export const MIN_VIEW_WIDTH = 160 // 5× in
export const MAX_VIEW_WIDTH = 3200 // 4× out

/**
 * Zoom by `factor` (>1 out, <1 in) keeping `center` (SVG coords, typically
 * the cursor) anchored. The width clamp drives the applied factor so height
 * scales by the same ratio and the aspect ratio is preserved.
 */
export function zoomViewBox(view: ViewBox, center: Point, factor: number): ViewBox {
  const width = Math.min(MAX_VIEW_WIDTH, Math.max(MIN_VIEW_WIDTH, view.width * factor))
  const applied = width / view.width
  return {
    x: center.x - (center.x - view.x) * applied,
    y: center.y - (center.y - view.y) * applied,
    width,
    height: view.height * applied,
  }
}

/** Pan by an SVG-space delta (drag direction: content follows the pointer). */
export function panViewBox(view: ViewBox, dx: number, dy: number): ViewBox {
  return { ...view, x: view.x - dx, y: view.y - dy }
}
