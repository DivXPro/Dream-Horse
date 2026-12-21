import { z } from 'zod'

export const AGENT_TASK_KINDS = ['chat', 'storyboard', 'camera-studio'] as const

export type AgentTaskKind = (typeof AGENT_TASK_KINDS)[number]

export const agentBudgetSchema = z.object({
  task: z.enum(AGENT_TASK_KINDS),
  usedSteps: z.number().int().nonnegative(),
  maxSteps: z.number().int().positive(),
})

export type AgentBudget = z.infer<typeof agentBudgetSchema>

export function parseAgentBudgetPart(part: unknown): AgentBudget | undefined {
  if (!part || typeof part !== 'object' || (part as { type?: unknown }).type !== 'data-agent-budget') {
    return undefined
  }
  const parsed = agentBudgetSchema.safeParse((part as { data?: unknown }).data)
  return parsed.success ? parsed.data : undefined
}
