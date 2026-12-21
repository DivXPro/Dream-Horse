import { isDataUIPart } from 'ai'
import type { UIMessage } from 'ai'

const interruptionPartTypes = {
  AGENT_MODEL_TIMEOUT: 'data-agent-model-timeout',
  AGENT_MODEL_CONNECTION_INTERRUPTED: 'data-agent-model-connection-interrupted',
} as const

export type AgentModelInterruptionCode = keyof typeof interruptionPartTypes
export const AGENT_MODEL_RETRY_KIND = 'dreamloom.model-response-retry'
const turnStatusPart = 'data-agent-turn-status'

export type AgentTurnStatus = 'running' | 'stopped' | 'error'

export function getAgentTurnStatus(message: UIMessage | undefined): AgentTurnStatus | undefined {
  if (message?.role !== 'assistant') return
  const part = message.parts.find((item) => item.type === turnStatusPart)
  const status = part && isDataUIPart(part) ? part.data : undefined
  if (status === 'running' || status === 'stopped' || status === 'error') return status
}

export function clearAgentTurnInterruption(message: UIMessage): UIMessage {
  const cleared = clearRecoverableModelInterruption(message)
  return cleared.parts.some(({ type }) => type === turnStatusPart)
    ? { ...cleared, parts: cleared.parts.filter(({ type }) => type !== turnStatusPart) }
    : cleared
}

export function withAgentTurnStatus(message: UIMessage, status: AgentTurnStatus, modelError?: AgentModelInterruptionCode): UIMessage {
  return {
    ...message,
    parts: [
      ...clearAgentTurnInterruption(message).parts,
      { type: turnStatusPart, data: status },
      ...(modelError ? [modelInterruptionPart(modelError)] : []),
    ],
  }
}

export function isRecoverableModelInterruption(code: string | undefined): code is AgentModelInterruptionCode {
  return code !== undefined && Object.hasOwn(interruptionPartTypes, code)
}

export function modelInterruptionPart(code: AgentModelInterruptionCode) {
  return { type: interruptionPartTypes[code], data: true } as const
}

export function getRecoverableModelInterruption(message: UIMessage | undefined): AgentModelInterruptionCode | undefined {
  if (message?.role !== 'assistant') return undefined
  if (message.parts.some(({ type }) => type === interruptionPartTypes.AGENT_MODEL_CONNECTION_INTERRUPTED)) {
    return 'AGENT_MODEL_CONNECTION_INTERRUPTED'
  }
  if (message.parts.some(({ type }) => type === interruptionPartTypes.AGENT_MODEL_TIMEOUT)) return 'AGENT_MODEL_TIMEOUT'
  return undefined
}

export function clearRecoverableModelInterruption(message: UIMessage): UIMessage {
  const code = getRecoverableModelInterruption(message)
  return code ? { ...message, parts: message.parts.filter(({ type }) => type !== interruptionPartTypes[code]) } : message
}

export function withoutDiscardedModelAttempts(message: UIMessage): UIMessage {
  const isRetry = (part: UIMessage['parts'][number]) =>
    part.type === 'custom' && part.kind === AGENT_MODEL_RETRY_KIND
  if (message.role !== 'assistant' || !message.parts.some(isRetry)) return message

  const parts: UIMessage['parts'] = []
  let start = 0
  for (const part of message.parts) {
    if (isRetry(part)) {
      parts.length = start
      continue
    }
    parts.push(part)
    if (part.type === 'step-start') start = parts.length
  }
  return { ...message, parts }
}
