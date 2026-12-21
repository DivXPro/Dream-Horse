import { describe, expect, it } from 'vitest'
import type { Shot } from '@dreamloom/script-core'
import {
  CARD_WIDTH,
  GRID_COLUMNS,
  MAX_ZOOM,
  MIN_ZOOM,
  gridPosition,
  panBy,
  shotCanvasPosition,
  zoomAt,
} from '../src/components/canvas-viewport.js'

describe('gridPosition', () => {
  it('lays out 3 columns left-to-right, top-to-bottom', () => {
    const first = gridPosition(0)
    const second = gridPosition(1)
    const fourth = gridPosition(GRID_COLUMNS)
    expect(second.x).toBeGreaterThan(first.x)
    expect(second.y).toBe(first.y)
    expect(fourth.x).toBe(first.x)
    expect(fourth.y).toBeGreaterThan(first.y)
    expect(second.x - first.x).toBeGreaterThan(CARD_WIDTH)
  })
})

describe('shotCanvasPosition', () => {
  const shot = { canvasX: 111, canvasY: 222 } as Shot
  it('prefers persisted coordinates and falls back to the grid', () => {
    expect(shotCanvasPosition(shot, 0)).toEqual({ x: 111, y: 222 })
    expect(shotCanvasPosition({} as Shot, 3)).toEqual(gridPosition(3))
  })
})

describe('zoomAt', () => {
  const view = { panX: 0, panY: 0, zoom: 1 }
  it('keeps the cursor anchored while zooming in', () => {
    const next = zoomAt(view, 400, 300, 1.25)
    expect(next.zoom).toBeCloseTo(1.25)
    // 光标下的画布点不动：(cursor - pan) / zoom 前后一致
    expect((400 - next.panX) / next.zoom).toBeCloseTo(400)
    expect((300 - next.panY) / next.zoom).toBeCloseTo(300)
  })
  it('clamps to MIN/MAX zoom', () => {
    expect(zoomAt(view, 0, 0, 100).zoom).toBe(MAX_ZOOM)
    expect(zoomAt(view, 0, 0, 0.001).zoom).toBe(MIN_ZOOM)
  })
})

describe('panBy', () => {
  it('moves content with the pointer', () => {
    expect(panBy({ panX: 10, panY: 20, zoom: 1 }, 5, -5)).toEqual({ panX: 15, panY: 15, zoom: 1 })
  })
})
