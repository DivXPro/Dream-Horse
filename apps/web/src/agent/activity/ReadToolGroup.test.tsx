import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { initI18n } from '../../i18n/index.js'
import { ReadToolGroup } from './ReadToolGroup.js'
import type { ToolPart } from '../tool-presentation.js'

afterEach(cleanup)

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

const read = (toolCallId: string, name: string, over: Partial<ToolPart> = {}): ToolPart => ({
  type: `tool-${name}`,
  toolCallId,
  state: 'output-available',
  output: {},
  toolMetadata: { impact: 'read' },
  ...over,
})

describe('ReadToolGroup', () => {
  test('is collapsed by default and summarizes the count', () => {
    render(
      <ReadToolGroup
        parts={[
          read('t1', 'list_characters', { output: { characters: [{ name: '老周' }] } }),
          read('t2', 'list_sets'),
        ]}
      />,
    )
    expect(screen.getByText('读取了 2 项资源')).toBeInTheDocument()
    expect(screen.queryByText('查询角色')).not.toBeInTheDocument()
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'false')
  })

  test('running state is a single activity line', () => {
    render(<ReadToolGroup parts={[read('t1', 'list_characters', { state: 'input-available', output: undefined })]} />)
    expect(screen.getByText('正在读取资源…')).toBeInTheDocument()
  })

  test('expanding shows one row per call with its friendly label and summary', () => {
    render(
      <ReadToolGroup
        parts={[
          read('t1', 'list_characters', { output: { characters: [{ name: '老周' }] } }),
          read('t2', 'list_props', { output: { props: [{ name: '罗经' }] } }),
        ]}
      />,
    )
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('查询角色')).toBeInTheDocument()
    expect(screen.getByText('查询道具')).toBeInTheDocument()
    expect(screen.getByText(/老周/)).toBeInTheDocument()
    expect(screen.getByText('共 1 个道具')).toBeInTheDocument()
    expect(screen.queryByText(/\{/)).not.toBeInTheDocument()
  })

  test('shows the chunk and total counts in an attachment activity row', () => {
    const part = read('attachment', 'read_attachment', { output: { content: '尾声', returnedChars: 2, totalChars: 261584 } })
    render(<ReadToolGroup parts={[part]} />)
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('本次读取 2 字 · 共 261584 字')).toBeInTheDocument()
  })

  test('a failed group starts expanded and reports the failure count', () => {
    render(
      <ReadToolGroup
        parts={[
          read('t1', 'list_characters'),
          read('t2', 'list_props', { state: 'output-error', errorText: 'provider down' }),
        ]}
      />,
    )
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('2 个工具调用 · 1 个失败')).toBeInTheDocument()
    expect(screen.getByText('provider down')).toBeInTheDocument()
  })

  test('the user can collapse a failed group and it stays collapsed on updates', () => {
    const failed = read('t2', 'list_props', { state: 'output-error', errorText: 'provider down' })
    const { rerender } = render(<ReadToolGroup parts={[read('t1', 'list_characters'), failed]} />)
    const toggle = screen.getByRole('button')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    rerender(<ReadToolGroup parts={[read('t1', 'list_characters', { output: { characters: [] } }), failed]} />)
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'false')
  })

  test('the collapsed title keeps the failure count visible', () => {
    render(
      <ReadToolGroup
        parts={[read('t1', 'list_characters'), read('t2', 'list_props', { state: 'output-error', errorText: 'provider down' })]}
      />,
    )
    const toggle = screen.getByRole('button')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveTextContent('读取了 2 项资源')
    expect(toggle).toHaveTextContent('1 个失败')
  })

  test('an error-shaped result counts as a failure and stays visible', () => {
    render(<ReadToolGroup parts={[read('t1', 'list_characters', { output: { error: '数据库不可用' } })]} />)
    expect(screen.getByRole('button')).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('失败:数据库不可用')).toBeInTheDocument()
    expect(screen.getByRole('button')).toHaveTextContent('1 个失败')
  })
})
