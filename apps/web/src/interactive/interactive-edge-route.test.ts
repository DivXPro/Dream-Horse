import { describe, expect, it } from 'vitest'
import { getInteractiveRoutePath } from './interactive-edge-route.js'

describe('interactive edge routes', () => {
  it('keeps forward routes curved by default', () => {
    const [path] = getInteractiveRoutePath({ x: 0, y: 0 }, { x: 200, y: 100 }, { lane: 17 })
    expect(path).toContain(' C ')
    expect(path).toContain(' S ')
  })

  it('draws rounded elbows with the same branch lanes', () => {
    const [curved, curvedX, curvedY] = getInteractiveRoutePath({ x: 0, y: 0 }, { x: 200, y: 100 }, { lane: 17 })
    const [rounded, roundedX, roundedY] = getInteractiveRoutePath(
      { x: 0, y: 0 }, { x: 200, y: 100 }, { lane: 17, style: 'rounded' },
    )
    expect(rounded).toMatch(/\bL\b/)
    expect(rounded).toMatch(/\bQ\b/)
    expect(rounded).not.toContain(' C ')
    expect([roundedX, roundedY]).toEqual([curvedX, curvedY])
    expect(curved).not.toBe(rounded)
  })

  it('rounds right angles with a smaller radius in narrow gaps', () => {
    const [path] = getInteractiveRoutePath({ x: -4, y: 0 }, { x: 4, y: 12 }, { style: 'rounded' })
    expect(path).toBe('M -4 0 L -2 0 Q 0 0 0 2 L 0 10 Q 0 12 2 12 L 4 12')
  })

  it('uses a ten pixel radius on regular bends', () => {
    const [path] = getInteractiveRoutePath({ x: 0, y: 0 }, { x: 200, y: 100 }, { style: 'rounded' })
    expect(path).toBe('M 0 0 L 90 0 Q 100 0 100 10 L 100 90 Q 100 100 110 100 L 200 100')
  })

  it('draws a straight segment between aligned handles when no branch lane is needed', () => {
    const [path] = getInteractiveRoutePath({ x: 0, y: 0 }, { x: 200, y: 0 }, { style: 'rounded' })
    expect(path).toBe('M 0 0 L 200 0')
  })
})
