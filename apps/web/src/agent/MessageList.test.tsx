import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'
import type { UIMessage } from 'ai'
import { MessageList } from './MessageList.js'

afterEach(cleanup)

describe('MessageList', () => {
  test('user messages align right, assistant renders markdown text', () => {
    const messages: UIMessage[] = [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: '帮我分镜' }] },
      { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: '**好的**,先读剧本' }] },
    ]
    const { container } = render(<MessageList messages={messages} status="ready" />)
    expect(screen.getByText('帮我分镜').closest('[data-role="user"]')).not.toBeNull()
    expect(screen.getByText('好的').tagName).toBe('STRONG')
    expect(container.querySelectorAll('[data-role="assistant"]').length).toBe(1)
  })

  test('tool parts render as ToolCard inside the flow', () => {
    const messages: UIMessage[] = [
      {
        id: 'm1',
        role: 'assistant',
        parts: [
          { type: 'tool-read_script', toolCallId: 'tc1', state: 'input-available', input: {} },
        ],
      },
    ]
    render(<MessageList messages={messages} status="streaming" />)
    expect(screen.getByText('读取剧本')).toBeDefined()
  })

  test('assistant markdown renders GFM tables as real table elements', () => {
    const messages: UIMessage[] = [
      {
        id: 'm1',
        role: 'assistant',
        parts: [
          { type: 'text', text: '| 人物 | 备注 |\n| --- | --- |\n| 林萧 | 复古风 |' },
        ],
      },
    ]
    const { container } = render(<MessageList messages={messages} status="ready" />)
    const table = container.querySelector('table')
    expect(table).not.toBeNull()
    expect(table?.querySelector('th')?.textContent).toBe('人物')
    expect(table?.querySelector('td')?.textContent).toBe('林萧')
  })
})
