import { expect, test } from 'vitest'
import { parseAgentChatBody } from '../src/chat-body.js'

const body = {
  sessionId: 'session-1',
  messages: [{ id: 'message-1', role: 'user', parts: [{ type: 'text', text: 'continue' }] }],
}

test('a chat request can explicitly continue after a task budget', () => {
  expect(parseAgentChatBody({ ...body, budgetContinuation: true })).toMatchObject({
    budgetContinuation: true,
  })
  expect(parseAgentChatBody({ ...body, budgetContinuation: false })).not.toHaveProperty('budgetContinuation')
})

test('budgetContinuation must be a boolean when supplied', () => {
  expect(() => parseAgentChatBody({ ...body, budgetContinuation: 'yes' })).toThrow(
    /budgetContinuation must be a boolean/,
  )
})
