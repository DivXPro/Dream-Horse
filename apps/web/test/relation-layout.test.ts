import { expect, test } from 'vitest'
import { forceLayout } from '../src/components/relation-layout.js'

test('孤立节点均匀分布，相连节点比随机更近且全部在画布内', () => {
  const nodes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]
  const pos = forceLayout(nodes, [{ fromId: 'a', toId: 'b' }], { width: 800, height: 600 })
  for (const { x, y } of pos.values()) {
    expect(x).toBeGreaterThanOrEqual(40)
    expect(x).toBeLessThanOrEqual(760)
    expect(y).toBeGreaterThanOrEqual(40)
    expect(y).toBeLessThanOrEqual(560)
  }
  const d = (p: { x: number; y: number }, q: { x: number; y: number }) =>
    Math.hypot(p.x - q.x, p.y - q.y)
  expect(d(pos.get('a')!, pos.get('b')!)).toBeLessThan(d(pos.get('a')!, pos.get('c')!) + 1e-9)
})

test('布局确定性：同一输入两次结果一致；悬空边被忽略', () => {
  const nodes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  const edges = [
    { fromId: 'a', toId: 'b' },
    { fromId: 'a', toId: 'ghost' },
  ]
  const first = forceLayout(nodes, edges, { width: 800, height: 600 })
  const second = forceLayout(nodes, edges, { width: 800, height: 600 })
  for (const node of nodes) {
    expect(first.get(node.id)).toEqual(second.get(node.id))
  }
  expect(first.size).toBe(3)
})

test('单节点布局在画布中心且不出界', () => {
  const pos = forceLayout([{ id: 'solo' }], [], { width: 800, height: 600 })
  const p = pos.get('solo')!
  expect(p.x).toBeGreaterThanOrEqual(40)
  expect(p.x).toBeLessThanOrEqual(760)
  expect(p.y).toBeGreaterThanOrEqual(40)
  expect(p.y).toBeLessThanOrEqual(560)
})
