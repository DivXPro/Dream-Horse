import { describe, expect, it } from 'vitest'
import { moveBoundary, trimLastSegment } from './roll-timeline.js'

describe('moveBoundary', () => {
  it('左段 += delta、右段 -= delta,两段总长不变', () => {
    expect(moveBoundary([3, 4, 2], 0, 0.5)).toEqual([3.5, 3.5, 2])
    expect(moveBoundary([3, 4, 2], 1, -1)).toEqual([3, 3, 3])
  })

  it('任一段不得跌破 1s:delta 被夹紧', () => {
    expect(moveBoundary([1.5, 4], 0, -2)).toEqual([1, 4.5])
    // 右段只有 1.5s,最多让出 0.5s → delta=2 被夹到 0.5。
    expect(moveBoundary([3, 1.5], 0, 2)).toEqual([3.5, 1])
  })

  it('越界 index / 非法 delta 原样返回', () => {
    expect(moveBoundary([3, 4], 1, 0.5)).toEqual([3, 4])
    expect(moveBoundary([3, 4], -1, 0.5)).toEqual([3, 4])
    expect(moveBoundary([3, 4], 0, Number.NaN)).toEqual([3, 4])
  })
})

describe('trimLastSegment', () => {
  it('只调整最后一段,整卷总长被 15s 夹住', () => {
    expect(trimLastSegment([3, 4], 6)).toEqual([3, 6])
    // 3 + 13 = 16 > 15 → 末段夹到 12。
    expect(trimLastSegment([3, 4], 13)).toEqual([3, 12])
  })

  it('末段不得跌破 1s;空数组原样返回', () => {
    expect(trimLastSegment([3, 4], 0.2)).toEqual([3, 1])
    expect(trimLastSegment([], 5)).toEqual([])
    expect(trimLastSegment([3, 4], Number.NaN)).toEqual([3, 4])
  })
})
