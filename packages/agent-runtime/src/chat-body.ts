import { isDramaContentLanguage } from '@dreamloom/script-core'
import { AgentRequestError } from './runtime.js'

export function parseAgentChatBody(payload: unknown) {
  const body = payload as {
    sessionId?: unknown
    messages?: unknown[]
    trigger?: unknown
    context?: unknown
    contentLanguage?: unknown
  } | null
  if (!body || typeof body.sessionId !== 'string' || !body.sessionId || !Array.isArray(body.messages)) {
    throw new AgentRequestError(400, 'INVALID_BODY', 'sessionId and messages are required')
  }
  if (body.context !== undefined && typeof body.context !== 'string') {
    throw new AgentRequestError(400, 'INVALID_BODY', 'context must be a string')
  }
  if (body.contentLanguage !== undefined && !isDramaContentLanguage(body.contentLanguage)) {
    throw new AgentRequestError(400, 'INVALID_BODY', 'contentLanguage must be a supported language')
  }
  const context = body.context?.trim().slice(0, 2000)
  return {
    sessionId: body.sessionId,
    message: body.messages.at(-1),
    regenerate: body.trigger === 'regenerate-message',
    ...(context ? { context } : {}),
    ...(body.contentLanguage ? { contentLanguage: body.contentLanguage } : {}),
  }
}
