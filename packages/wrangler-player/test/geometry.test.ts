import { describe, expect, it, vi } from 'vitest'
import { getVideoRects, resizeCanvas, videoPointToStage } from '@dreamloom/wrangler-plugin-sdk'

const viewport = { width: 400, height: 600 }
const video = { width: 1920, height: 1080 }

describe('plugin geometry', () => {
  it('centers contained video and maps normalized points to stage pixels', () => {
    const rect = { x: 0, y: 187.5, width: 400, height: 225 }
    expect(getVideoRects(viewport, video)).toEqual({ videoRect: rect, visibleVideoRect: rect })
    expect(videoPointToStage(rect, { x: 0.25, y: 0.75 })).toEqual({ x: 100, y: 356.25 })
  })

  it('reports both the full and visible rectangles for cover', () => {
    const { videoRect, visibleVideoRect } = getVideoRects(viewport, video, 'cover')
    expect(videoRect?.x).toBeCloseTo(-333.3333)
    expect(videoRect?.y).toBe(0)
    expect(videoRect?.width).toBeCloseTo(1066.6667)
    expect(videoRect?.height).toBe(600)
    expect(visibleVideoRect).toEqual({ x: 0, y: 0, width: 400, height: 600 })
  })

  it('leaves both rectangles undefined until stage and media have dimensions', () => {
    expect(getVideoRects(viewport, { width: 0, height: 0 })).toEqual({
      videoRect: undefined,
      visibleVideoRect: undefined,
    })
    expect(getVideoRects({ width: 0, height: 600 }, video).videoRect).toBeUndefined()
  })

  it('changes the backing store only when the rounded physical size changes', () => {
    const canvas = document.createElement('canvas')
    const setWidth = vi.spyOn(canvas, 'width', 'set')
    const setHeight = vi.spyOn(canvas, 'height', 'set')
    expect(resizeCanvas(canvas, { width: 100.25, height: 50.25, pixelRatio: 2 })).toBe(true)
    expect(canvas.width).toBe(201)
    expect(canvas.height).toBe(101)
    expect(resizeCanvas(canvas, { width: 100.3, height: 50.3, pixelRatio: 2 })).toBe(false)
    expect(resizeCanvas(canvas, { width: 110, height: 50.3, pixelRatio: 2 })).toBe(true)
    expect(setWidth).toHaveBeenCalledTimes(2)
    expect(setHeight).toHaveBeenCalledTimes(1)
  })
})
