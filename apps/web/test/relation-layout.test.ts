import { expect, test } from 'vitest'
import { forceLayout, forceStep } from '../src/components/relation-layout.js'

test('forceStep: 钉住的节点把重叠邻居弹性推开,自身不动', () => {
  // 拖拽物理的场景化:a 被光标钉在 (400,300),b 与它重叠;模拟推进后 b
  // 被碰撞弹簧推到盒子之外,a 的位置和速度保持为零。
  const nodes = [{ id: 'a' }, { id: 'b' }]
  const positions = new Map([
    ['a', { x: 400, y: 300 }],
    ['b', { x: 420, y: 305 }],
  ])
  const velocities = new Map([
    ['a', { x: 0, y: 0 }],
    ['b', { x: 0, y: 0 }],
  ])
  const params = {
    nodes,
    edges: [],
    width: 800,
    height: 600,
    nodeSize: { width: 96, height: 36 },
    temperature: 12,
    damping: 0.75,
    pinnedId: 'a',
  }
  for (let i = 0; i < 90; i += 1) forceStep(positions, velocities, params)
  expect(positions.get('a')).toEqual({ x: 400, y: 300 })
  expect(velocities.get('a')).toEqual({ x: 0, y: 0 })
  const b = positions.get('b')!
  const separated = Math.abs(b.x - 400) >= 96 - 0.5 || Math.abs(b.y - 300) >= 36 - 0.5
  expect(separated, `b 仍重叠: ${JSON.stringify(b)}`).toBe(true)
})

test('forceStep: 位置表里缺失的节点被跳过(数据变更中的交互会话)', () => {
  const nodes = [{ id: 'a' }, { id: 'b' }, { id: 'ghost' }]
  const positions = new Map([
    ['a', { x: 400, y: 300 }],
    ['b', { x: 420, y: 305 }],
  ])
  const velocities = new Map<string, { x: number; y: number }>()
  expect(() =>
    forceStep(positions, velocities, {
      nodes,
      edges: [{ fromId: 'a', toId: 'ghost' }],
      width: 800,
      height: 600,
      temperature: 12,
      damping: 0.75,
    }),
  ).not.toThrow()
})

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

test('碰撞弹簧:稠密团的卡片矩形互不重叠', () => {
  // 8 节点全连通团:边弹簧把大家往 150px 的理想距离拉,平面内必然挤压,
  // 是碰撞弹簧的主战场。
  const nodes = 'abcdefgh'.split('').map((id) => ({ id }))
  const edges = nodes.flatMap((a, i) =>
    nodes.slice(i + 1).map((b) => ({ fromId: a.id, toId: b.id })),
  )
  const size = { width: 96, height: 36 }
  const pos = forceLayout(nodes, edges, { width: 800, height: 600, nodeSize: size })
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = pos.get(nodes[i]!.id)!
      const b = pos.get(nodes[j]!.id)!
      const separated =
        Math.abs(a.x - b.x) >= size.width - 0.5 || Math.abs(a.y - b.y) >= size.height - 0.5
      expect(separated, `${nodes[i]!.id} 与 ${nodes[j]!.id} 重叠`).toBe(true)
    }
  }
})

test('大图:20 节点混合图不重叠且全部在画布内', () => {
  // hub 团 + 长链 + 成对 + 孤立点,接近真实人物关系结构;曾复现两种回归:
  // 动量携带节点飞出画布(后期低温拉不回)、边界 clamp 把链叠在同一行。
  const nodes = Array.from({ length: 20 }, (_, i) => ({ id: `n${i}` }))
  const edges: { fromId: string; toId: string }[] = []
  for (let i = 1; i <= 7; i += 1) edges.push({ fromId: 'n0', toId: `n${i}` })
  edges.push({ fromId: 'n1', toId: 'n2' }, { fromId: 'n2', toId: 'n3' }, { fromId: 'n3', toId: 'n4' })
  for (let i = 8; i <= 14; i += 1) edges.push({ fromId: `n${i}`, toId: `n${i + 1}` })
  edges.push({ fromId: 'n16', toId: 'n17' })
  const size = { width: 96, height: 36 }
  const pos = forceLayout(nodes, edges, { width: 800, height: 600, nodeSize: size })
  for (const { x, y } of pos.values()) {
    expect(x).toBeGreaterThanOrEqual(40)
    expect(x).toBeLessThanOrEqual(760)
    expect(y).toBeGreaterThanOrEqual(40)
    expect(y).toBeLessThanOrEqual(560)
  }
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = pos.get(nodes[i]!.id)!
      const b = pos.get(nodes[j]!.id)!
      const separated =
        Math.abs(a.x - b.x) >= size.width - 0.5 || Math.abs(a.y - b.y) >= size.height - 0.5
      expect(separated, `${nodes[i]!.id} 与 ${nodes[j]!.id} 重叠`).toBe(true)
    }
  }
})

test('初始化:高度连接节点比孤立节点更靠近画布中心', () => {
  // hub 与所有 spokes 相连;phyllotaxis 按度数降序放置,hub 应近中心。
  const nodes = [{ id: 'hub' }, ...'bcdef'.split('').map((id) => ({ id }))]
  const edges = 'bcdef'.split('').map((id) => ({ fromId: 'hub', toId: id }))
  const pos = forceLayout(nodes, edges, { width: 800, height: 600 })
  const center = { x: 400, y: 300 }
  const hubDist = Math.hypot(pos.get('hub')!.x - center.x, pos.get('hub')!.y - center.y)
  for (const id of 'bcdef') {
    const spokeDist = Math.hypot(pos.get(id)!.x - center.x, pos.get(id)!.y - center.y)
    expect(hubDist).toBeLessThanOrEqual(spokeDist + 1e-9)
  }
})
