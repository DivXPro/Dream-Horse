import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { RelationGraph, squirclePath } from '../src/components/RelationGraph.js'

/** 从 squirclePath 的 d(M + 4×C + Z,全绝对坐标)取轮廓包围盒。 */
function pathBBox(d: string) {
  const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number)
  const xs = nums.filter((_, i) => i % 2 === 0)
  const ys = nums.filter((_, i) => i % 2 === 1)
  return {
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  }
}

test('squirclePath 生成 iOS 超椭圆轮廓:整圈 4 段三次贝塞尔,控制系数 0.9568', () => {
  // n≈4.552 的超椭圆,每象限一段三次贝塞尔,k=0.9568 时 45° 处过对角点
  // 0.8588(圆弧只有 0.7071,角更饱满——这就是 iOS 图标的「连续曲率」)。
  expect(squirclePath(10, 20, 72, 96)).toBe(
    'M 46 20 C 80.44 20 82 22.07 82 68 C 82 113.93 80.44 116 46 116 ' +
      'C 11.56 116 10 113.93 10 68 C 10 22.07 11.56 20 46 20 Z',
  )
})

test('渲染两个节点文本与边上的 label 文本；点击节点触发 onNodeClick', () => {
  const onNodeClick = vi.fn()
  render(
    <RelationGraph
      nodes={[
        { id: 'n1', name: '林萧', color: '#f59e0b' },
        { id: 'n2', name: '老周' },
      ]}
      edges={[{ id: 'e1', fromId: 'n1', toId: 'n2', label: '师徒' }]}
      onNodeClick={onNodeClick}
    />,
  )
  expect(screen.getByText('林萧')).toBeInTheDocument()
  expect(screen.getByText('老周')).toBeInTheDocument()
  expect(screen.getByText('师徒', { selector: 'tspan' })).toBeInTheDocument()

  fireEvent.click(screen.getByText('林萧'))
  expect(onNodeClick).toHaveBeenCalledTimes(1)
  expect(onNodeClick).toHaveBeenCalledWith('n1')

  fireEvent.click(screen.getByText('老周'))
  expect(onNodeClick).toHaveBeenCalledWith('n2')
})

test('无边时节点仍渲染', () => {
  render(
    <RelationGraph nodes={[{ id: 'n1', name: '独行侠' }]} edges={[]} onNodeClick={() => {}} />,
  )
  expect(screen.getByText('独行侠')).toBeInTheDocument()
})

test('节点卡为 4:3(高:宽)超椭圆小卡片:有形象图渲染 image,无图保持颜色底', () => {
  render(
    <RelationGraph
      nodes={[
        { id: 'n1', name: '林萧', color: '#f59e0b', imageUrl: '/api/assets/asset_1' },
        { id: 'n2', name: '老周', color: '#3b82f6' },
      ]}
      edges={[]}
      onNodeClick={() => {}}
    />,
  )
  const card1 = screen.getByTestId('relation-node-n1')
  // iOS 式圆角:轮廓是超椭圆 path,不再是 rx 圆角矩形。
  const base1 = card1.querySelector('path')!
  expect(base1.getAttribute('d')).toBeTruthy()
  expect(card1.querySelector('rect')).toBeNull()
  // 竖版小卡片:高:宽 = 4:3。
  const bbox = pathBBox(base1.getAttribute('d')!)
  expect(bbox.height / bbox.width).toBeCloseTo(4 / 3)
  // 有形象图:卡片内渲染 image,指向形象图地址,轮廓超椭圆裁剪。
  const image = card1.querySelector('image')
  expect(image).not.toBeNull()
  expect(image!.getAttribute('href')).toBe('/api/assets/asset_1')
  expect(image!.getAttribute('clip-path')).toMatch(/^url\(#relation-clip-n1\)$/)
  const clip = card1.querySelector('clipPath#relation-clip-n1 path')
  expect(clip?.getAttribute('d')).toBe(base1.getAttribute('d'))

  // 无形象图:不渲染 image,底色用角色颜色。
  const card2 = screen.getByTestId('relation-node-n2')
  expect(card2.querySelector('image')).toBeNull()
  expect(card2.querySelector('path')!.getAttribute('fill')).toBe('#3b82f6')
})

test('节点卡底部半透明黑色渐变遮罩,人名显示在卡片底部', () => {
  const { container } = render(
    <RelationGraph
      nodes={[{ id: 'n1', name: '林萧', color: '#f59e0b' }]}
      edges={[]}
      onNodeClick={() => {}}
    />,
  )
  // 渐变定义:落端是半透明黑。
  const gradient = container.querySelector('linearGradient#relation-node-shade')
  expect(gradient).not.toBeNull()
  const stops = [...gradient!.querySelectorAll('stop')]
  const last = stops[stops.length - 1]!
  expect(last.getAttribute('stop-color')).toBe('#000000')
  expect(Number(last.getAttribute('stop-opacity'))).toBeGreaterThan(0)
  // 每个节点都铺一层该渐变遮罩(与底色同一条超椭圆 path)。
  const card = screen.getByTestId('relation-node-n1')
  const paths = [...card.querySelectorAll('path')]
  const shade = paths.find((p) => p.getAttribute('fill') === 'url(#relation-node-shade)')
  expect(shade).toBeDefined()
  expect(shade!.getAttribute('d')).toBe(paths[0]!.getAttribute('d'))
  // 人名在卡片下半部(底部),不再垂直居中。
  const bbox = pathBBox(shade!.getAttribute('d')!)
  const centerY = (bbox.minY + bbox.maxY) / 2
  const nameY = Number(screen.getByText('林萧').getAttribute('y'))
  expect(nameY).toBeGreaterThan(centerY)
})
