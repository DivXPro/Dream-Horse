import { expect, test } from 'vitest'
import {
  DEFAULT_AGENT_STEP_BUDGETS,
  agentStepBudgetsFromEnv,
  resolveAgentTaskKind,
} from '../src/agent/step-budgets.js'

test('task budgets are unlimited by default', () => {
  expect(DEFAULT_AGENT_STEP_BUDGETS).toEqual({
    chat: 0,
    storyboard: 0,
    'camera-studio': 0,
  })
  expect(agentStepBudgetsFromEnv({})).toEqual(DEFAULT_AGENT_STEP_BUDGETS)
})

test('task budgets can be overridden one task at a time', () => {
  expect(agentStepBudgetsFromEnv({
    AGENT_STEP_BUDGET_CHAT: '12',
    AGENT_STEP_BUDGET_STORYBOARD: '0',
    AGENT_STEP_BUDGET_CAMERA_STUDIO: '48',
  })).toEqual({
    chat: 12,
    storyboard: 0,
    'camera-studio': 48,
  })
})

test('invalid task budgets fail startup instead of being ignored', () => {
  expect(() => agentStepBudgetsFromEnv({ AGENT_STEP_BUDGET_CHAT: '-1' })).toThrow(/AGENT_STEP_BUDGET_CHAT/)
  expect(() => agentStepBudgetsFromEnv({ AGENT_STEP_BUDGET_CAMERA_STUDIO: 'many' })).toThrow(
    /AGENT_STEP_BUDGET_CAMERA_STUDIO/,
  )
})

test('Camera Studio takes precedence over the storyboard task kind', () => {
  expect(resolveAgentTaskKind({ cameraStudio: true, autoStoryboard: true })).toBe('camera-studio')
  expect(resolveAgentTaskKind({ cameraStudio: false, autoStoryboard: true })).toBe('storyboard')
  expect(resolveAgentTaskKind({ cameraStudio: false, autoStoryboard: false })).toBe('chat')
})
