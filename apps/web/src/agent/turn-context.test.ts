import { expect, test } from 'vitest'
import type { UIMessage } from 'ai'
import { agentTurnContext } from './turn-context.js'

function userMessage(id: string, parts: UIMessage['parts']): UIMessage {
  return { id, role: 'user', parts }
}

function assistantMessage(id: string, parts: UIMessage['parts'] = []): UIMessage {
  return { id, role: 'assistant', parts }
}

test('tags the turn with the streaming assistant message and the user instruction', () => {
  const messages = [
    userMessage('u1', [{ type: 'text', text: '把这句话改短' }]),
    assistantMessage('a1', [
      { type: 'text', text: '好' },
      { type: 'tool-update_block', toolCallId: 'call_1', state: 'input-available', input: {} },
    ]),
  ]
  expect(agentTurnContext(messages)).toEqual({
    agentMessageId: 'a1',
    instruction: '把这句话改短',
  })
})

test('joins multiple text parts into one instruction', () => {
  const messages = [
    userMessage('u1', [
      { type: 'text', text: '第一段' },
      { type: 'file', filename: 'a.png', mediaType: 'image/png', url: '/api/assets/a.png' },
      { type: 'text', text: '第二段' },
    ]),
    assistantMessage('a1'),
  ]
  expect(agentTurnContext(messages)).toMatchObject({ instruction: '第一段\n第二段' })
})

test('omits the instruction for an attachment-only user message', () => {
  const messages = [
    userMessage('u1', [
      { type: 'file', filename: 'a.png', mediaType: 'image/png', url: '/api/assets/a.png' },
    ]),
    assistantMessage('a1'),
  ]
  const context = agentTurnContext(messages)
  expect(context).toEqual({ agentMessageId: 'a1' })
  expect('instruction' in context).toBe(false)
})

test('ignores blank instructions', () => {
  const messages = [userMessage('u1', [{ type: 'text', text: '   ' }]), assistantMessage('a1')]
  expect(agentTurnContext(messages)).toEqual({ agentMessageId: 'a1' })
})

test('returns nothing when there is no message', () => {
  expect(agentTurnContext([])).toEqual({})
})

test('returns nothing while the last message is still the user turn', () => {
  // 快照尚未追上本轮 assistant 回复:宁可只标 source,也不要标错消息 id。
  const messages = [assistantMessage('a0'), userMessage('u1', [{ type: 'text', text: '改短' }])]
  expect(agentTurnContext(messages)).toEqual({})
})

test('tags the message id when no user instruction precedes it', () => {
  expect(agentTurnContext([assistantMessage('a1')])).toEqual({ agentMessageId: 'a1' })
})
