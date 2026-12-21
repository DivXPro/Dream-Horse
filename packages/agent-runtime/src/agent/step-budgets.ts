import { AGENT_TASK_KINDS } from '@dreamloom/script-core'
import type { AgentTaskKind } from '@dreamloom/script-core'

export { AGENT_TASK_KINDS }
export type { AgentTaskKind }
export type AgentStepBudgets = Record<AgentTaskKind, number>

/** Zero means unlimited: the model decides when the turn is complete. */
export const DEFAULT_AGENT_STEP_BUDGETS: AgentStepBudgets = {
  chat: 0,
  storyboard: 0,
  'camera-studio': 0,
}

const STEP_BUDGET_ENV: Record<AgentTaskKind, string> = {
  chat: 'AGENT_STEP_BUDGET_CHAT',
  storyboard: 'AGENT_STEP_BUDGET_STORYBOARD',
  'camera-studio': 'AGENT_STEP_BUDGET_CAMERA_STUDIO',
}

const MIN_STEP_BUDGET = 0
const MAX_STEP_BUDGET = 500

export function resolveAgentTaskKind(input: {
  cameraStudio: boolean
  autoStoryboard: boolean
}): AgentTaskKind {
  if (input.cameraStudio) return 'camera-studio'
  return input.autoStoryboard ? 'storyboard' : 'chat'
}

export function agentStepBudgetsFromEnv(
  env: Record<string, string | undefined>,
): AgentStepBudgets {
  const budgets = { ...DEFAULT_AGENT_STEP_BUDGETS }
  for (const task of AGENT_TASK_KINDS) {
    const name = STEP_BUDGET_ENV[task]
    const raw = env[name]?.trim()
    if (!raw) continue
    const value = Number(raw)
    if (!Number.isSafeInteger(value) || value < MIN_STEP_BUDGET || value > MAX_STEP_BUDGET) {
      throw new Error(`${name} must be an integer from ${MIN_STEP_BUDGET} to ${MAX_STEP_BUDGET}`)
    }
    budgets[task] = value
  }
  return budgets
}
