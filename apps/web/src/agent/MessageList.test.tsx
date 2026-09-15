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

  test('streaming status shows the 16-dot matrix thinking loader', () => {
    const messages: UIMessage[] = []
    const { container } = render(<MessageList messages={messages} status="streaming" />)
    const loader = screen.getByRole('status', { name: 'PI 正在思考' })
    expect(loader.querySelectorAll('.pi-thinking-dot')).toHaveLength(16)
    // 内圈 4 点(索引 5,6,9,10)先亮,外圈延迟 192ms 跟进
    const inner = [5, 6, 9, 10]
    const dots = [...loader.querySelectorAll<HTMLSpanElement>('.pi-thinking-dot')]
    dots.forEach((dot, i) => {
      expect(dot.style.getPropertyValue('--d')).toBe(inner.includes(i) ? '0' : '192')
    })
    expect(container.querySelector('[data-role]')).toBeNull()
  })

  test('long user text folds with an expand toggle, short text stays plain', async () => {
    const { fireEvent } = await import('@testing-library/react')
    const longText = '这段文本很长。'.repeat(30) // 210 字,超过折叠阈值
    const shortText = '帮我分镜'
    const messages: UIMessage[] = [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: longText }] },
      { id: 'm2', role: 'user', parts: [{ type: 'text', text: shortText }] },
    ]
    const { container } = render(<MessageList messages={messages} status="ready" />)

    // 长文本默认折叠:line-clamp 类 + 「展开」切换按钮
    const longP = screen.getByText(longText)
    expect(longP.closest('p')).toHaveClass('line-clamp-3')
    const toggle = screen.getByRole('button', { name: '展开' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    // 短文本保持原有渲染,无折叠、无切换按钮
    const shortP = screen.getByText(shortText)
    expect(shortP.closest('p')).not.toHaveClass('line-clamp-3')
    expect(shortP.closest('[data-role="user"]')?.querySelector('button')).toBeNull()

    // 点击展开 → 去掉 clamp、文案变「收起」;再点收起 → 恢复折叠
    fireEvent.click(toggle)
    expect(longP.closest('p')).not.toHaveClass('line-clamp-3')
    expect(screen.getByRole('button', { name: '收起' })).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByRole('button', { name: '收起' }))
    expect(container.querySelector('p.line-clamp-3')).not.toBeNull()
    expect(screen.getByRole('button', { name: '展开' })).toHaveAttribute('aria-expanded', 'false')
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
