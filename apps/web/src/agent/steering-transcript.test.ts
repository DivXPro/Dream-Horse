import type { UIMessage } from 'ai'
import { expect, test } from 'vitest'
import { insertSteeringMessages, steeringInsertion } from './steering-transcript.js'

test('places multiple instructions between streamed text updates without losing content', () => {
  const assistant = (text: string): UIMessage => ({
    id: 'assistant', role: 'assistant', parts: [{ type: 'text', text }],
  })
  const first: UIMessage = { id: 'first', role: 'user', parts: [{ type: 'text', text: 'first instruction' }] }
  const second: UIMessage = { id: 'second', role: 'user', parts: [{ type: 'text', text: 'second instruction' }] }
  const firstInsertion = steeringInsertion([assistant('before')], first)!
  const secondInsertion = steeringInsertion([assistant('before middle')], second)!

  const result = insertSteeringMessages([assistant('before middle after')], [firstInsertion, secondInsertion])
  expect(result.map(({ role, parts }) => [role, parts[0]])).toEqual([
    ['assistant', { type: 'text', text: 'before' }],
    ['user', first.parts[0]],
    ['assistant', { type: 'text', text: ' middle' }],
    ['user', second.parts[0]],
    ['assistant', { type: 'text', text: ' after' }],
  ])
  expect(new Set(result.map(({ id }) => id)).size).toBe(result.length)
})

test('places an instruction before an assistant response that has not started', () => {
  const initial: UIMessage = { id: 'initial', role: 'user', parts: [{ type: 'text', text: 'start' }] }
  const followUp: UIMessage = { id: 'follow-up', role: 'user', parts: [{ type: 'text', text: 'adjust' }] }
  const assistant: UIMessage = { id: 'assistant', role: 'assistant', parts: [{ type: 'text', text: 'done' }] }
  const insertion = steeringInsertion([initial], followUp)!

  expect(insertSteeringMessages([initial, assistant], [insertion]).map(({ id }) => id))
    .toEqual(['initial', 'follow-up', 'assistant'])
})
