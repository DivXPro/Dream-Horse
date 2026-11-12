import { describe, expect, it } from 'vitest'
import { bucketStart, groupIntoBuckets } from './history-buckets.js'

// UTC+8 的 offset 为 -480 分钟(getTimezoneOffset 的符号约定)
const CST = -480

describe('bucketStart', () => {
  it('aligns 5 minute buckets to local clocks', () => {
    const at = Date.UTC(2026, 10, 13, 2, 7, 31) // 本地 10:07:31
    expect(bucketStart(at, '5m', CST)).toBe(Date.UTC(2026, 10, 13, 2, 5))
  })

  it('aligns 15 minute and hourly buckets', () => {
    const at = Date.UTC(2026, 10, 13, 2, 7, 31)
    expect(bucketStart(at, '15m', CST)).toBe(Date.UTC(2026, 10, 13, 2, 0))
    expect(bucketStart(at, '1h', CST)).toBe(Date.UTC(2026, 10, 13, 2, 0))
  })

  it('aligns day buckets to local midnight', () => {
    const at = Date.UTC(2026, 10, 13, 20, 0) // 本地次日 04:00
    expect(bucketStart(at, 'day', CST)).toBe(Date.UTC(2026, 10, 13, 16, 0))
  })
})

describe('groupIntoBuckets', () => {
  const items = [
    { id: 'a', startedAt: Date.UTC(2026, 10, 13, 2, 1) },
    { id: 'b', startedAt: Date.UTC(2026, 10, 13, 2, 4) },
    { id: 'd', startedAt: Date.UTC(2026, 10, 13, 2, 6) },
  ]

  it('groups by bucket and keeps item order', () => {
    const buckets = groupIntoBuckets(items, '5m', CST)
    expect(buckets).toHaveLength(2)
    expect(buckets[0]!.items.map((item) => item.id)).toEqual(['a', 'b'])
    expect(buckets[1]!.items.map((item) => item.id)).toEqual(['d'])
    expect(buckets[0]!.end - buckets[0]!.start).toBe(5 * 60_000)
  })

  it('never emits empty buckets', () => {
    const buckets = groupIntoBuckets([items[0]!], 'day', CST)
    expect(buckets).toHaveLength(1)
  })
})
