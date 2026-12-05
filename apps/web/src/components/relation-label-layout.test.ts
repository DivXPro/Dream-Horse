import { describe, expect, test } from 'vitest'
import { layoutRelationLabels, wrapRelationLabel } from './relation-label-layout.js'

const NODE_SIZE = { width: 72, height: 96 }
const CANVAS = { width: 800, height: 600 }

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  )
}

describe('wrapRelationLabel', () => {
  test('wraps CJK prose at the width limit', () => {
    expect(wrapRelationLabel('盼赎身后共同生活', 50, 10, 2).lines).toEqual([
      '盼赎身后',
      '共同生活',
    ])
  })

  test('caps long labels with an ellipsis and reports truncation', () => {
    const wrapped = wrapRelationLabel('陪嫁闺蜜教唆逃跑并卷走银两', 50, 10, 2)
    expect(wrapped.truncated).toBe(true)
    expect(wrapped.lines).toHaveLength(2)
    expect(wrapped.lines[1]!.endsWith('…')).toBe(true)
  })

  test('ignores whitespace-only labels', () => {
    expect(wrapRelationLabel('   ', 50, 10, 2)).toEqual({ lines: [], truncated: false })
  })
})

describe('layoutRelationLabels', () => {
  const positions = new Map([
    ['a', { x: 240, y: 300 }],
    ['b', { x: 560, y: 300 }],
  ])

  test('moves a wide label clear of both character cards', () => {
    const placements = layoutRelationLabels(
      ['a', 'b'],
      [{ id: 'ab', fromId: 'a', toId: 'b', label: '陪嫁闺蜜，教唆逃跑并卷走银两' }],
      positions,
      NODE_SIZE,
      CANVAS,
    )
    const placement = placements.get('ab')!
    expect(placement).toBeDefined()

    const paddedNodeSize = {
      width: NODE_SIZE.width + 8,
      height: NODE_SIZE.height + 8,
    }
    for (const point of positions.values()) {
      expect(
        overlaps(placement.rect, {
          x: point.x - paddedNodeSize.width / 2,
          y: point.y - paddedNodeSize.height / 2,
          ...paddedNodeSize,
        }),
      ).toBe(false)
    }
  })

  test('keeps labels of identical edges from stacking', () => {
    const placements = layoutRelationLabels(
      ['a', 'b'],
      [
        { id: 'ab-1', fromId: 'a', toId: 'b', label: '共同经营当铺并互相隐瞒' },
        { id: 'ab-2', fromId: 'a', toId: 'b', label: '以婚约交换自由' },
      ],
      positions,
      NODE_SIZE,
      CANVAS,
    )
    expect(overlaps(placements.get('ab-1')!.rect, placements.get('ab-2')!.rect)).toBe(false)
  })

  test('skips dangling and blank edges', () => {
    const placements = layoutRelationLabels(
      ['a', 'b'],
      [
        { id: 'dangling', fromId: 'a', toId: 'missing', label: '失踪' },
        { id: 'blank', fromId: 'a', toId: 'b', label: ' ' },
      ],
      positions,
      NODE_SIZE,
      CANVAS,
    )
    expect(placements.size).toBe(0)
  })
})
