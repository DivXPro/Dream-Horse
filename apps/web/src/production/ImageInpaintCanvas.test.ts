import { describe, expect, test } from 'vitest'
import { coverRect, pointerToImagePoint } from './ImageInpaintCanvas.js'

describe('ImageInpaintCanvas geometry', () => {
  test('cover fit centers a wide image inside a square frame', () => {
    const rect = coverRect({ width: 1024, height: 512 }, { width: 200, height: 200 })
    expect(rect.width).toBe(400)
    expect(rect.height).toBe(200)
    expect(rect.offsetX).toBe(-100)
    expect(rect.offsetY).toBe(0)
  })

  test('pointer maps back to natural image pixels after cover cropping', () => {
    const image = { width: 1024, height: 512 }
    const box = { width: 200, height: 200 }
    expect(pointerToImagePoint({ x: 100, y: 100 }, image, box)).toEqual({ x: 512, y: 256 })
    expect(pointerToImagePoint({ x: 0, y: 0 }, image, box)).toEqual({ x: 256, y: 0 })
    expect(pointerToImagePoint({ x: 200, y: 200 }, image, box)).toEqual({ x: 768, y: 512 })
  })
})
