import { isDramaContentLanguage } from '@dreamloom/script-core'
import { z } from 'zod'
import { AgentRequestError } from './runtime.js'

const modelSelectionSchema = z.object({ provider: z.string().min(1), model: z.string().min(1) }).nullish()

export function parseAgentModelSelection(value: unknown) {
  const result = modelSelectionSchema.safeParse(value)
  if (!result.success) {
    throw new AgentRequestError(400, 'INVALID_BODY', 'modelSelection must contain a provider and model')
  }
  return result.data
}

export function parseAgentChatBody(payload: unknown) {
  const body = payload as {
    sessionId?: unknown
    messages?: unknown[]
    trigger?: unknown
    retryModelTimeout?: unknown
    continueTurn?: unknown
    continueAfterMessageId?: unknown
    context?: unknown
    contentLanguage?: unknown
    budgetContinuation?: unknown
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
  if (body.budgetContinuation !== undefined && typeof body.budgetContinuation !== 'boolean') {
    throw new AgentRequestError(400, 'INVALID_BODY', 'budgetContinuation must be a boolean')
  }
  const context = body.context?.trim().slice(0, 2000)
  if (body.retryModelTimeout !== undefined && typeof body.retryModelTimeout !== 'boolean') {
    throw new AgentRequestError(400, 'INVALID_BODY', 'retryModelTimeout must be a boolean')
  }
  if (body.continueTurn !== undefined && typeof body.continueTurn !== 'boolean') {
    throw new AgentRequestError(400, 'INVALID_BODY', 'continueTurn must be a boolean')
  }
  if (body.continueAfterMessageId !== undefined && body.continueAfterMessageId !== null &&
    typeof body.continueAfterMessageId !== 'string') {
    throw new AgentRequestError(400, 'INVALID_BODY', 'continueAfterMessageId must be a message ID or null')
  }
  return {
    sessionId: body.sessionId,
    message: body.messages.at(-1),
    regenerate: body.trigger === 'regenerate-message',
    ...(body.retryModelTimeout ? { retryModelTimeout: true } : {}),
    ...(body.continueTurn ? { continueTurn: true } : {}),
    ...(body.continueAfterMessageId !== undefined ? { continueAfterMessageId: body.continueAfterMessageId } : {}),
    ...(body.budgetContinuation ? { budgetContinuation: true } : {}),
    ...(context ? { context } : {}),
    ...(body.contentLanguage ? { contentLanguage: body.contentLanguage } : {}),
  }
}
