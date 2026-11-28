import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { initI18n } from '../../i18n/index.js'
import { TodoListCard } from './TodoListCard.js'

afterEach(cleanup)

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

test('shows progress and keeps the disclosure state across Todo snapshots', () => {
  const first = [
    { id: 'read', content: '读原文', status: 'completed' as const },
    { id: 'translate', content: '续译第 7–9 场', status: 'in_progress' as const },
    { id: 'review', content: '检查译文', status: 'pending' as const },
  ]
  const updated = first.map((todo) => ({
    ...todo,
    status: todo.id === 'review' ? 'in_progress' as const : 'completed' as const,
  }))
  const { rerender } = render(<TodoListCard todos={first} streaming />)
  const toggle = screen.getByRole('button', { name: /任务计划/ })
  expect(toggle).toHaveTextContent('1 / 3 已完成')
  expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('续译第 7–9 场')
  expect(screen.getByText('进行中')).not.toHaveClass('sr-only')

  fireEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  rerender(<TodoListCard todos={updated} streaming />)
  expect(toggle).toHaveTextContent('2 / 3 已完成')
  expect(toggle).toHaveAttribute('aria-expanded', 'false')

  fireEvent.click(toggle)
  expect(screen.getByRole('listitem', { current: 'step' })).toHaveTextContent('检查译文')
  rerender(<TodoListCard todos={first} streaming={false} />)
  expect(screen.getByText('续译第 7–9 场').closest('li')).toHaveTextContent('未完成')
  expect(screen.getByText('未完成')).toHaveClass('sr-only')
})
