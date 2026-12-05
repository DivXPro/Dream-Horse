import '@testing-library/jest-dom/vitest'
import { render, screen } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import { initI18n } from '@/i18n/index.js'
import { RelationGraph } from './RelationGraph.js'

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

test('shows a compact edge summary while keeping the full relation in its title', () => {
  const label = '陪嫁闺蜜，教唆逃跑并卷走银两'
  render(
    <RelationGraph
      nodes={[
        { id: 'a', name: '梅姬' },
        { id: 'b', name: '小圆' },
      ]}
      edges={[{ id: 'ab', fromId: 'a', toId: 'b', label }]}
      onNodeClick={() => {}}
    />,
  )

  const group = screen.getByTestId('relation-edge-label-ab')
  expect(group.querySelector('title')).toHaveTextContent(label)
  expect(group.querySelector('text')).toHaveTextContent('…')
})
