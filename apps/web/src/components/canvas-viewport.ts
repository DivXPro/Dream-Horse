import type { Shot } from '@dreamloom/script-core'

/**
 * Viewport math for the storyboard canvas. Pure functions — the view owns
 * pointer handling, this module owns the testable arithmetic. The canvas is
 * a DOM plane: cards are absolutely positioned in canvas coordinates, the
 * viewport applies `translate(panX, panY) scale(zoom)` on the plane element.
 */

export type Viewport = { panX: number; panY: number; zoom: number }

export const MIN_ZOOM = 0.25
export const MAX_ZOOM = 2

/** Card size and derived-grid geometry (canvas coordinates). */
export const CARD_WIDTH = 320
export const CARD_HEIGHT = 400
export const GRID_GAP = 40
export const GRID_ORIGIN = 40
export const GRID_COLUMNS = 3

/** Derived grid slot for a shot without persisted canvas coordinates. */
export function gridPosition(index: number): { x: number; y: number } {
  const col = index % GRID_COLUMNS
  const row = Math.floor(index / GRID_COLUMNS)
  return {
    x: GRID_ORIGIN + col * (CARD_WIDTH + GRID_GAP),
    y: GRID_ORIGIN + row * (CARD_HEIGHT + GRID_GAP),
  }
}

/** A shot's canvas position: persisted coordinates win, else its grid slot. */
export function shotCanvasPosition(shot: Shot, index: number): { x: number; y: number } {
  if (shot.canvasX !== undefined && shot.canvasY !== undefined) {
    return { x: shot.canvasX, y: shot.canvasY }
  }
  return gridPosition(index)
}

/** Zoom by `factor` keeping the cursor (viewport-relative px) anchored. */
export function zoomAt(
  view: Viewport,
  cursorX: number,
  cursorY: number,
  factor: number,
): Viewport {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor))
  const applied = zoom / view.zoom
  return {
    zoom,
    panX: cursorX - (cursorX - view.panX) * applied,
    panY: cursorY - (cursorY - view.panY) * applied,
  }
}

/** Pan by a screen-space delta (content follows the pointer). */
export function panBy(view: Viewport, dx: number, dy: number): Viewport {
  return { ...view, panX: view.panX + dx, panY: view.panY + dy }
}
