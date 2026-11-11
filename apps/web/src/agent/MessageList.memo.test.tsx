import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { UIMessage } from 'ai'
import { initI18n } from '../i18n/index.js'
import { MessageList } from './MessageList.js'

/**
 * 回归:流式期间 messages 每个 delta 都会换新数组,如果历史消息的 markdown
 * 跟着重解析,长会话会把主线程占满(实测 26 个 long task / 9.2s,滚动与按钮
 * 动画全卡)。这里用带计数的 react-markdown 替身锁住「文本不变不重解析」。
 */
const { renders } = vi.hoisted(() => ({ renders: [] as string[] }))

vi.mock('react-markdown', async () => {
  const React = await import('react')
  return {
    default: (props: { children?: unknown }) => {
      renders.push(String(props.children ?? ''))
      return React.createElement('div', null, props.children as string)
    },
  }
})

afterEach(() => {
  cleanup()
  renders.length = 0
})

beforeEach(async () => {
  localStorage.clear()
  localStorage.setItem('dreamloom-language', 'zh-CN')
  await initI18n()
})

const textMessage = (id: string, role: 'user' | 'assistant', text: string): UIMessage => ({
  id,
  role,
  parts: [{ type: 'text', text }],
})

test('streaming a new delta does not re-parse unchanged history markdown', () => {
  const history: UIMessage[] = [
    textMessage('u1', 'user', '帮我看看这两场戏'),
    textMessage('a1', 'assistant', '第一段历史正文,含**粗体**。'),
    textMessage('a2', 'assistant', '第二段历史正文。'),
  ]
  const { rerender } = render(
    <MessageList
      messages={[...history, textMessage('a3', 'assistant', '正在输出')]}
      status="streaming"
    />,
  )
  expect(renders).toContain('第一段历史正文,含**粗体**。')
  expect(renders).toContain('第二段历史正文。')

  renders.length = 0
  // 模拟流式增量:只替换最后一条 assistant 消息的文本
  rerender(
    <MessageList
      messages={[...history, textMessage('a3', 'assistant', '正在输出第二段')]}
      status="streaming"
    />,
  )
  // 历史消息的 markdown 一次都不应重新解析
  expect(renders).not.toContain('第一段历史正文,含**粗体**。')
  expect(renders).not.toContain('第二段历史正文。')
})
