import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { UIMessage } from 'ai'
import { MessageList } from './MessageList.js'

afterEach(cleanup)

const userMsg = (id: string, text: string): UIMessage => ({
  id,
  role: 'user',
  parts: [{ type: 'text', text }],
})

describe('MessageList error & edit interactions', () => {
  test('error status attaches the failure notice to the transcript end with a retry entry', () => {
    const onRetry = vi.fn()
    render(<MessageList messages={[userMsg('m1', 'hi')]} status="error" onRetry={onRetry} />)
    expect(screen.getByText('连接中断,请重试。')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    // error 态不再显示思考点
    expect(screen.queryByRole('status', { name: 'PI 正在思考' })).toBeNull()
  })

  test('pencil opens the inline editor with the full text; 发送 submits the edit', () => {
    const onEdit = vi.fn()
    render(
      <MessageList
        messages={[userMsg('m1', '帮我分镜'), { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: '好的' }] }]}
        status="ready"
        onEditMessage={onEdit}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '编辑消息' }))
    const textarea = screen.getByLabelText('编辑消息内容')
    expect(textarea).toHaveValue('帮我分镜')
    // 气泡被编辑器取代
    expect(screen.queryByRole('button', { name: '编辑消息' })).toBeNull()

    fireEvent.change(textarea, { target: { value: '改成自动分镜' } })
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(onEdit).toHaveBeenCalledWith('m1', '改成自动分镜')
    // 编辑器关闭,回到气泡渲染
    expect(screen.queryByLabelText('编辑消息内容')).toBeNull()
  })

  test('取消与 Escape 都放弃编辑且不触发回调', () => {
    const onEdit = vi.fn()
    render(<MessageList messages={[userMsg('m1', '原文')]} status="ready" onEditMessage={onEdit} />)
    fireEvent.click(screen.getByRole('button', { name: '编辑消息' }))
    fireEvent.change(screen.getByLabelText('编辑消息内容'), { target: { value: '改过的' } })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(onEdit).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('编辑消息内容')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '编辑消息' }))
    fireEvent.keyDown(screen.getByLabelText('编辑消息内容'), { key: 'Escape' })
    expect(onEdit).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('编辑消息内容')).toBeNull()
  })

  test('busy (submitted/streaming) hides the edit entry', () => {
    render(<MessageList messages={[userMsg('m1', 'hi')]} status="streaming" onEditMessage={vi.fn()} />)
    expect(screen.queryByRole('button', { name: '编辑消息' })).toBeNull()
  })

  test('renders file parts as download cards and allows file-only empty-text edit', () => {
    const onEdit = vi.fn()
    const message: UIMessage = {
      id: 'm1',
      role: 'user',
      parts: [{ type: 'file', url: 'http://localhost/api/a1/content', mediaType: 'text/plain', filename: 'note.txt' }],
    }
    render(<MessageList messages={[message]} status="ready" onEditMessage={onEdit} />)
    const link = screen.getByRole('link', { name: /note.txt/ })
    expect(link).toHaveAttribute('href', 'http://localhost/api/a1/content')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noreferrer')
    fireEvent.click(screen.getByRole('button', { name: '编辑消息' }))
    expect(screen.getByRole('button', { name: '发送' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    expect(onEdit).toHaveBeenCalledWith('m1', '')
  })

  test('blank edit cannot be submitted', () => {
    const onEdit = vi.fn()
    render(<MessageList messages={[userMsg('m1', '原文')]} status="ready" onEditMessage={onEdit} />)
    fireEvent.click(screen.getByRole('button', { name: '编辑消息' }))
    fireEvent.change(screen.getByLabelText('编辑消息内容'), { target: { value: '   ' } })
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled()
    expect(onEdit).not.toHaveBeenCalled()
  })
})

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

    // 长文本默认折叠为 5 行:开关是箭头图标,在最后一行文字下面独立一行,
    // 不绝对定位、文本列不留白
    const longP = screen.getByText(longText)
    expect(longP.closest('p')).toHaveClass('line-clamp-5')
    expect(longP.closest('p')).not.toHaveClass('pr-6')
    const toggle = screen.getByRole('button', { name: '展开' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle.textContent).toBe('')
    expect(toggle.querySelector('svg')).not.toBeNull()
    expect(toggle).not.toHaveClass('absolute')
    // 按钮紧跟在文本块之后 = 独占一行,位于最后一行文字下面
    expect(toggle.previousElementSibling?.tagName).toBe('P')

    // 短文本保持原有渲染,无折叠、无切换按钮
    const shortP = screen.getByText(shortText)
    expect(shortP.closest('p')).not.toHaveClass('line-clamp-5')
    expect(shortP.closest('[data-role="user"]')?.querySelector('button')).toBeNull()

    // 点击展开 → 去掉 clamp、开关变「收起」;再点收起 → 恢复折叠
    fireEvent.click(toggle)
    expect(screen.getByText(longText).closest('p')).not.toHaveClass('line-clamp-5')
    const collapse = screen.getByRole('button', { name: '收起' })
    expect(collapse).toHaveAttribute('aria-expanded', 'true')
    expect(collapse.querySelector('svg')).not.toBeNull()
    fireEvent.click(collapse)
    expect(container.querySelector('p.line-clamp-5')).not.toBeNull()
    expect(screen.getByRole('button', { name: '展开' })).toHaveAttribute('aria-expanded', 'false')
  })

  test('collapse preview merges hard newlines so every clamped line stays text', () => {
    // 多空行长文本:空行也占 line-clamp 行数,不合并的话原生省略号会落在
    // 某行行首,那一行就只剩「…」没有字。
    const paragraphy = `${'第一段内容，字里行间有信息。'.repeat(6)}\n\n`.repeat(8)
    const messages: UIMessage[] = [
      { id: 'm1', role: 'user', parts: [{ type: 'text', text: paragraphy }] },
    ]
    const { container } = render(<MessageList messages={messages} status="ready" />)
    const clamped = container.querySelector('p.line-clamp-5')
    expect(clamped).not.toBeNull()
    // 折叠预览合并硬换行:每行都是真实文字
    expect(clamped!.textContent).not.toContain('\n')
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

  describe('scroll following', () => {
    const scrollEl = (container: HTMLElement) =>
      container.querySelector<HTMLElement>('.overflow-y-auto')!

    // jsdom 的 scrollHeight/clientHeight 恒为 0,按场景注入视口度量。
    const setMetrics = (el: HTMLElement, scrollHeight: number, clientHeight: number) => {
      Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight })
      Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight })
    }

    const chat = (n: number): UIMessage[] =>
      Array.from({ length: n }, (_, i) => ({
        id: `m${i}`,
        role: 'assistant' as const,
        parts: [{ type: 'text' as const, text: `回复 ${i}` }],
      }))

    test('streaming chunks keep the view pinned while at the bottom', () => {
      const { container, rerender } = render(<MessageList messages={chat(3)} status="streaming" />)
      const el = scrollEl(container)
      setMetrics(el, 1000, 400)
      rerender(<MessageList messages={chat(4)} status="streaming" />)
      expect(el.scrollTop).toBe(1000)
      setMetrics(el, 1400, 400)
      rerender(<MessageList messages={chat(5)} status="streaming" />)
      expect(el.scrollTop).toBe(1400)
    })

    test('scrolling up pauses auto-scroll; returning near the bottom resumes it', () => {
      const { container, rerender } = render(<MessageList messages={chat(3)} status="streaming" />)
      const el = scrollEl(container)
      setMetrics(el, 1000, 400)
      rerender(<MessageList messages={chat(4)} status="streaming" />)
      expect(el.scrollTop).toBe(1000)
      // 浏览器会对程序化滚动补发 scroll 事件;jsdom 不会,手动补一发同步内部位置
      fireEvent.scroll(el)

      // 用户上翻看历史:其后的流式增量不得把视图拽回底部
      el.scrollTop = 200
      fireEvent.scroll(el)
      setMetrics(el, 1400, 400)
      rerender(<MessageList messages={chat(5)} status="streaming" />)
      expect(el.scrollTop).toBe(200)

      // 滚回底部附近(距底 50px < 120px):恢复跟随
      el.scrollTop = 950
      fireEvent.scroll(el)
      setMetrics(el, 1800, 400)
      rerender(<MessageList messages={chat(6)} status="streaming" />)
      expect(el.scrollTop).toBe(1800)
    })

    test('sending a new message re-pins the view to the bottom', () => {
      const { container, rerender } = render(<MessageList messages={chat(3)} status="streaming" />)
      const el = scrollEl(container)
      setMetrics(el, 1000, 400)
      rerender(<MessageList messages={chat(4)} status="streaming" />)
      fireEvent.scroll(el)
      // 用户上翻,暂停跟随
      el.scrollTop = 200
      fireEvent.scroll(el)
      setMetrics(el, 1400, 400)
      const withUser: UIMessage[] = [
        ...chat(4),
        { id: 'u1', role: 'user', parts: [{ type: 'text', text: '继续' }] },
      ]
      rerender(<MessageList messages={withUser} status="submitted" />)
      expect(el.scrollTop).toBe(1400)
    })
  })
})
