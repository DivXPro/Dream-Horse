import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { ReasoningUIPart } from 'ai'
import { initI18n } from '../../i18n/index.js'
import { ThinkingActivity } from './ThinkingActivity.js'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

const reasoning = (text: string, state: 'streaming' | 'done' = 'done'): ReasoningUIPart => ({
  type: 'reasoning',
  text,
  state,
})

describe('ThinkingActivity', () => {
  test('streams as a single running line without auto-expanding', () => {
    render(<ThinkingActivity parts={[reasoning('先在脑中过一遍场景', 'streaming')]} streaming />)
    expect(screen.getByText('正在思考…')).toBeInTheDocument()
    expect(screen.queryByText('先在脑中过一遍场景')).not.toBeInTheDocument()
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'false')
  })

  test('completed reasoning shows a measured duration for this page session', () => {
    vi.useFakeTimers()
    const { rerender } = render(<ThinkingActivity parts={[reasoning('推理', 'streaming')]} streaming />)
    vi.advanceTimersByTime(1200)
    rerender(<ThinkingActivity parts={[reasoning('推理', 'done')]} streaming={false} />)
    expect(screen.getByText('思考过程 · 1 秒')).toBeInTheDocument()
  })

  test('history loaded without timing does not fabricate a duration', () => {
    render(<ThinkingActivity parts={[reasoning('历史推理')]} streaming={false} />)
    expect(screen.getByText('思考过程')).toBeInTheDocument()
    expect(screen.queryByText(/秒/)).not.toBeInTheDocument()
  })

  test('expands and collapses its text, and keeps the user choice during streaming', () => {
    const { rerender } = render(<ThinkingActivity parts={[reasoning('第一段推理')]} streaming />)
    const toggle = screen.getByRole('button')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('第一段推理')).toBeInTheDocument()

    // 流式更新延续同一组的展开选择。
    rerender(<ThinkingActivity parts={[reasoning('第一段推理继续展开')]} streaming />)
    expect(screen.getByText('第一段推理继续展开')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('第一段推理继续展开')).not.toBeInTheDocument()
  })

  test('empty reasoning text shows status only, never an empty panel', () => {
    render(<ThinkingActivity parts={[reasoning('   ')]} streaming={false} />)
    expect(screen.getByText('思考过程')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
