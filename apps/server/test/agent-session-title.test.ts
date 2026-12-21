import { describe, expect, test } from 'vitest'
import type { UIMessage } from 'ai'
import {
  conversationExcerpt,
  normalizeSessionTitle,
  SESSION_TITLE_MAX,
} from '@dreamloom/agent-runtime/agent/session-title'

function message(role: 'user' | 'assistant', text: string, id = text): UIMessage {
  return { id, role, parts: [{ type: 'text', text }] }
}

describe('session title helpers', () => {
  test('excerpt keeps only conversation text and labels speakers', () => {
    expect(
      conversationExcerpt([
        message('user', '帮我把第二集自动分镜'),
        { id: 'a1', role: 'assistant', parts: [{ type: 'tool-read_script', toolCallId: 't1', state: 'output-available', input: {}, output: {} }] } as unknown as UIMessage,
        message('assistant', '好的,我先读一下剧本。'),
      ]),
    ).toBe('User: 帮我把第二集自动分镜\n\nAssistant: 好的,我先读一下剧本。')
  })

  test('normalizes quotes, labels and trailing punctuation', () => {
    expect(normalizeSessionTitle('标题: “第二集自动分镜。”')).toBe('第二集自动分镜')
    expect(normalizeSessionTitle('Title: "Storyboard episode 2."')).toBe('Storyboard episode 2')
  })

  test('takes the first line and caps the title length', () => {
    const title = normalizeSessionTitle('第一行\n第二行')
    expect(title).toBe('第一行')
    expect([...normalizeSessionTitle('超'.repeat(50))].length).toBe(SESSION_TITLE_MAX)
  })
})
