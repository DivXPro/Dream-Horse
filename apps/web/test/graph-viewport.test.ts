import { describe, expect, it } from 'vitest'
import { MAX_VIEW_WIDTH, MIN_VIEW_WIDTH, panViewBox, zoomViewBox } from '../src/components/graph-viewport.js'

const BASE = { x: 0, y: 0, width: 800, height: 600 }

describe('zoomViewBox', () => {
  it('zooms in around the center point, preserving aspect', () => {
    const next = zoomViewBox(BASE, { x: 400, y: 300 }, 0.5)
    expect(next).toEqual({ x: 200, y: 150, width: 400, height: 300 })
  })

  it('keeps an off-center anchor fixed', () => {
    const anchor = { x: 200, y: 100 }
    const next = zoomViewBox(BASE, anchor, 0.5)
    // The anchor stays at the same relative position: (anchor - x) / width.
    expect((anchor.x - next.x) / next.width).toBeCloseTo((anchor.x - BASE.x) / BASE.width)
    expect((anchor.y - next.y) / next.height).toBeCloseTo((anchor.y - BASE.y) / BASE.height)
    expect(next.width / next.height).toBeCloseTo(BASE.width / BASE.height)
  })

  it('clamps zoom-in at MIN_VIEW_WIDTH without drifting the center', () => {
    let view = BASE
    for (let i = 0; i < 20; i += 1) view = zoomViewBox(view, { x: 400, y: 300 }, 0.5)
    expect(view.width).toBe(MIN_VIEW_WIDTH)
    expect(view.height).toBeCloseTo(MIN_VIEW_WIDTH * (BASE.height / BASE.width))
    // Center of the canvas stays centered through clamped zooms.
    expect(view.x + view.width / 2).toBeCloseTo(400)
    expect(view.y + view.height / 2).toBeCloseTo(300)
  })

  it('clamps zoom-out at MAX_VIEW_WIDTH', () => {
    let view = BASE
    for (let i = 0; i < 20; i += 1) view = zoomViewBox(view, { x: 400, y: 300 }, 2)
    expect(view.width).toBe(MAX_VIEW_WIDTH)
  })
})

describe('panViewBox', () => {
  it('shifts the window opposite the drag delta', () => {
    expect(panViewBox(BASE, 30, -20)).toEqual({ x: -30, y: 20, width: 800, height: 600 })
  })
})
