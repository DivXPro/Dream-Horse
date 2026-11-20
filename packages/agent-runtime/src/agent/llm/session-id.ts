import { createHash } from 'node:crypto'
import type { AgentLlmSessionScope } from './types.js'

export function llmSessionId({ dramaId, userId, sessionId }: AgentLlmSessionScope): string {
  return createHash('sha256').update(JSON.stringify([dramaId, userId, sessionId])).digest('hex')
}
