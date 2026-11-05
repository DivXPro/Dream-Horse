import { describe, expect, it } from 'vitest'
import { moveBoundary, segmentColor, trimLastSegment } from './roll-timeline.js'

describe('segmentColor', () => {
  it('交错冷暖色相,相邻分镜及循环边界都不使用相近色', () => {
    expect(Array.from({ length: 8 }, (_, index) => segmentColor(index).dot)).toEqual([
      'bg-sky-500',
      'bg-amber-500',
      'bg-violet-500',
      'bg-emerald-500',
      'bg-rose-500',
      'bg-cyan-500',
      'bg-orange-600',
      'bg-sky-500',
    ])
  })
})

describe('moveBoundary', () => {
  it('扩展左段先挪用剩余余额:总长变长,右段宽度不变', () => {
    // Σ9 / 15,余额 6:delta 全部来自余额。
    expect(moveBoundary([3, 4, 2], 0, 0.5)).toEqual([3.5, 4, 2])
    expect(moveBoundary([3, 4, 2], 1, 2)).toEqual([3, 6, 2])
  })

  it('余额耗尽后再压缩右段(右段最多压到 1s)', () => {
    // Σ15 / 15,余额 0:delta=2,右段只有 2s 可让 1s → 夹到 1。
    expect(moveBoundary([13, 2], 0, 2)).toEqual([14, 1])
    // Σ14.5 / 15,余额 0.5:先挪用 0.5,再从右段扣 1。
    expect(moveBoundary([12, 2.5], 0, 1.5)).toEqual([13.5, 1.5])
  })

  it('收缩左段把时长归还余额,右段不动', () => {
    expect(moveBoundary([3, 4, 2], 1, -1)).toEqual([3, 3, 2])
    // 左段不得跌破 1s:delta=-2 被夹到 -0.5,右段不变。
    expect(moveBoundary([1.5, 4], 0, -2)).toEqual([1, 4])
  })

  it('自定义预算按它算余额', () => {
    // Σ4 / 5,余额 1:delta=3 → 挪用 1 + 右段让 1,夹到 2。
    expect(moveBoundary([2, 2], 0, 3, 1, 5)).toEqual([4, 1])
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
