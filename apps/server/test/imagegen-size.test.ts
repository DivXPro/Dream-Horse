import { describe, expect, test } from 'vitest'
import {
  clampDimensions,
  fitWithinRatio,
  formatRatio,
  GOOGLE_RATIOS,
  KLING_RATIOS,
  MINIMAX_RATIOS,
  nearestRatio,
  nearestSize,
  OPENAI_1X_SIZES,
  roundToMultiple,
} from '../src/imagegen/size.js'

describe('nearestRatio', () => {
  test('exact matches win', () => {
    expect(nearestRatio({ width: 1600, height: 900 }, GOOGLE_RATIOS)).toEqual({ w: 16, h: 9 })
    expect(nearestRatio({ width: 1024, height: 1024 }, KLING_RATIOS)).toEqual({ w: 1, h: 1 })
  })
  test('approximate ratios snap to the closest enum', () => {
    expect(nearestRatio({ width: 1024, height: 576 }, MINIMAX_RATIOS)).toEqual({ w: 16, h: 9 })
    expect(nearestRatio({ width: 1200, height: 1000 }, KLING_RATIOS)).toEqual({ w: 1, h: 1 })
    expect(nearestRatio({ width: 600, height: 1200 }, KLING_RATIOS)).toEqual({ w: 9, h: 16 })
  })
})

describe('nearestSize (openai 1.x)', () => {
  test('landscape/portrait/square pick the right fixed size', () => {
    expect(nearestSize({ width: 1500, height: 900 }, OPENAI_1X_SIZES)).toEqual({ width: 1536, height: 1024 })
    expect(nearestSize({ width: 900, height: 1500 }, OPENAI_1X_SIZES)).toEqual({ width: 1024, height: 1536 })
    expect(nearestSize({ width: 1100, height: 1000 }, OPENAI_1X_SIZES)).toEqual({ width: 1024, height: 1024 })
  })
})

describe('roundToMultiple', () => {
  test('rounds to multiples of 16', () => {
    expect(roundToMultiple(1000, 16)).toBe(1008)
    expect(roundToMultiple(1024, 16)).toBe(1024)
  })
})

describe('fitWithinRatio', () => {
  test('in-range sizes pass through', () => {
    expect(fitWithinRatio({ width: 1024, height: 1024 }, 1 / 3, 3)).toEqual({ width: 1024, height: 1024 })
  })
  test('out-of-range ratios are clamped by adjusting one side', () => {
    // Too wide: width 5000 / height 500 = 10 → clamp to 3
    expect(fitWithinRatio({ width: 5000, height: 500 }, 1 / 3, 3)).toEqual({ width: 5000, height: 1667 })
    // Too tall: 500/5000 → clamp to 1/3
    expect(fitWithinRatio({ width: 500, height: 5000 }, 1 / 3, 3)).toEqual({ width: 1667, height: 5000 })
  })
})

describe('clampDimensions', () => {
  test('shrinks oversized dims preserving ratio', () => {
    expect(clampDimensions({ width: 8192, height: 4096 }, 720, 4096)).toEqual({ width: 4096, height: 2048 })
  })
  test('keeps in-range dims', () => {
    expect(clampDimensions({ width: 2048, height: 2048 }, 720, 4096)).toEqual({ width: 2048, height: 2048 })
  })
  test('grows undersized dims up to the lower bound when possible', () => {
    const r = clampDimensions({ width: 100, height: 50 }, 720, 4096)
    expect(r.width).toBeGreaterThanOrEqual(720)
  })
})

describe('formatRatio', () => {
  test('formats w:h', () => {
    expect(formatRatio({ w: 16, h: 9 })).toBe('16:9')
  })
})
