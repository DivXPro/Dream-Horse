import type { UIMessage } from 'ai'

/** 消息里的文本 parts 拼成本轮指令;纯附件消息没有指令。 */
function userInstructionText(message: UIMessage | undefined): string | undefined {
  if (!message || message.role !== 'user') return undefined
  const text = message.parts
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n')
    .trim()
  return text === '' ? undefined : text
}

/**
 * 历史批次要回链到发起它的那轮对话:assistant 消息 id + 触发这轮的用户指令。
 * ai v7 的 onToolCall 只给 toolCall,所以从消息快照里取——流式中的本轮回复就是
 * 最后一条 assistant 消息(多步回合的文本与多次工具调用累加在同一条消息里),
 * 它之前那条 user 消息即本轮指令。
 *
 * 最后一条不是 assistant 消息(快照尚未追上本轮回复)时返回空:宁可这批只标
 * `source: 'agent'` 而不带消息 id,也不要标错。
 */
export function agentTurnContext(messages: UIMessage[]): {
  agentMessageId?: string
  instruction?: string
} {
  const last = messages.length - 1
  const assistant = messages[last]
  if (!assistant || assistant.role !== 'assistant') return {}
  const instruction = userInstructionText(messages[last - 1])
  return { agentMessageId: assistant.id, ...(instruction ? { instruction } : {}) }
}
