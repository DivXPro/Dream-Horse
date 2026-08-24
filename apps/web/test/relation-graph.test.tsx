import '@testing-library/jest-dom/vitest'
import { expect, test, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { RelationGraph } from '../src/components/RelationGraph.js'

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
  expect(screen.getByText('师徒')).toBeInTheDocument()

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
