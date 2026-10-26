import { describe, expect, it } from 'vitest'
import { computePageBreaks } from '../pagination/paginate.js'
import { PAGINATION_CONFIGS } from '../pagination/pagination-config.js'

describe('computePageBreaks', () => {
  it('fits everything on one page when heights sum under the content area', () => {
    expect(computePageBreaks([100, 200, 300], 864)).toEqual([])
  })

  it('breaks before the block that would overflow', () => {
    // 800 用完,下一块 100 溢出 → 断在索引 1 前
    expect(computePageBreaks([800, 100, 64], 864)).toEqual([1])
    // 第二页 100+64=164,后面 800 溢出 → 断在索引 3 前
    expect(computePageBreaks([800, 100, 64, 800], 864)).toEqual([1, 3])
  })

  it('no break at the exact fit', () => {
    expect(computePageBreaks([400, 464, 100], 864)).toEqual([2])
  })

  it('never breaks before the first block, even when it overflows a page', () => {
    expect(computePageBreaks([2000, 100], 864)).toEqual([1])
  })

  it('puts an over-long block on its current page and breaks after it', () => {
    // 块 1 超长:留在页 2 起点溢出,块 2 断到页 3
    expect(computePageBreaks([100, 2000, 100], 864)).toEqual([1, 2])
  })

  it('handles an empty document', () => {
    expect(computePageBreaks([], 864)).toEqual([])
  })
})

describe('PAGINATION_CONFIGS', () => {
  it('derives contentHeight from page height and vertical margins', () => {
    expect(PAGINATION_CONFIGS.hollywood.contentHeight).toBe(1056 - 32 - 32)
    expect(PAGINATION_CONFIGS.asian.contentHeight).toBe(1123 - 32 - 32)
  })

  it('keeps the paper width unchanged between formats', () => {
    expect(PAGINATION_CONFIGS.hollywood.pageWidth).toBe(816)
    expect(PAGINATION_CONFIGS.asian.pageWidth).toBe(816)
  })
})
