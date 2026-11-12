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
