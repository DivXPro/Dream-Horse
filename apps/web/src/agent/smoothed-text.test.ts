import { describe, expect, test } from 'vitest'
import { nextRevealIndex } from './smoothed-text.js'

describe('nextRevealIndex', () => {
  test('stops exactly at the target length', () => {
    expect(nextRevealIndex(42, 42, 16, true)).toBe(42)
    expect(nextRevealIndex(45, 42, 16, true)).toBe(42)
  })

  test('never overshoots the arrived text', () => {
    expect(nextRevealIndex(41, 42, 1000, true)).toBe(42)
  })

  test('always advances at least one character per frame', () => {
    expect(nextRevealIndex(0, 10, 1, true)).toBeGreaterThan(0)
  })

  test('drains a burst of arrived text within a few seconds while streaming', () => {
    let index = 0
    let elapsed = 0
    while (index < 300 && elapsed < 10_000) {
      index = nextRevealIndex(index, 300, 16, true)
      elapsed += 16
    }
    expect(index).toBe(300)
    // 一次到齐 300 字,也应在大约 2s 内追平(而非一帧全出或拖到 6s)
    expect(elapsed).toBeGreaterThan(1500)
    expect(elapsed).toBeLessThan(3000)
  })

  test('finishes the remaining backlog at a readable pace, not in one frame', () => {
    let index = 250
    let elapsed = 0
    while (index < 300 && elapsed < 2000) {
      index = nextRevealIndex(index, 300, 16, false)
      elapsed += 16
    }
    expect(index).toBe(300)
    // 50 字尾巴:明显不是一帧跳完,但要在一秒内收干净。
    expect(elapsed).toBeGreaterThan(200)
    expect(elapsed).toBeLessThan(800)
  })

  test('does not slow down a stream that is already arriving slowly', () => {
    let index = 0
    let target = 0
    for (let i = 0; i < 30; i++) {
      // 上游每 50ms 到 1 个字:积压始终很小,显示进度必须跟得上
      target += 1
      index = nextRevealIndex(index, target, 50, true)
    }
    expect(index).toBe(target)
  })
})
