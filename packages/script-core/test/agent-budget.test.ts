import { expect, test } from 'vitest'
import { parseAgentBudgetPart } from '../src/agent-budget.js'

test('parses a task budget marker from a transcript part', () => {
  expect(parseAgentBudgetPart({
    type: 'data-agent-budget',
    data: { task: 'camera-studio', usedSteps: 32, maxSteps: 32 },
  })).toEqual({ task: 'camera-studio', usedSteps: 32, maxSteps: 32 })
})

test('ignores malformed or unrelated transcript parts', () => {
  expect(parseAgentBudgetPart({ type: 'data-agent-budget', data: { task: 'unknown' } })).toBeUndefined()
  expect(parseAgentBudgetPart({ type: 'text', text: 'not a budget' })).toBeUndefined()
})
