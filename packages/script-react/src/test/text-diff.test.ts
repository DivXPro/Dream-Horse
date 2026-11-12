import { expect, test } from 'vitest'
import { diffSegments } from '../extensions/text-diff.js'

test('marks only the changed run', () => {
  expect(diffSegments('她推开窗。', '她轻轻推开窗。')).toEqual([
    { type: 'same', text: '她' },
    { type: 'insert', text: '轻轻' },
    { type: 'same', text: '推开窗。' },
  ])
})

test('reports deletions when text shrinks', () => {
  expect(diffSegments('他大声喊叫。', '他喊叫。')).toEqual([
    { type: 'same', text: '他' },
    { type: 'delete', text: '大声' },
    { type: 'same', text: '喊叫。' },
  ])
})

test('returns a single same segment for identical input', () => {
  expect(diffSegments('台词', '台词')).toEqual([{ type: 'same', text: '台词' }])
})

// 替换段必须按「删除在插入之前」排列:装饰插件用 offset 依次累加,顺序一
// 变,插入与删除就会落到同一位置。
test('orders a replacement as delete before insert', () => {
  expect(diffSegments('她走开。', '她跑开。')).toEqual([
    { type: 'same', text: '她' },
    { type: 'delete', text: '走' },
    { type: 'insert', text: '跑' },
    { type: 'same', text: '开。' },
  ])
})

// 相邻同类段必须合并:否则同一段文字会产出多个装饰,渲染出重复的 widget。
test('never leaves two adjacent segments of the same type', () => {
  const segments = diffSegments('她推窗。她走开。', '她轻轻推窗。她跑开。')
  expect(segments.length).toBeGreaterThan(3)
  for (let i = 1; i < segments.length; i += 1) {
    expect(segments[i]!.type).not.toBe(segments[i - 1]!.type)
  }
})
