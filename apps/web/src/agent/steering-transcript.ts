import type { UIMessage } from 'ai'

type Position = { index: number; offset: number }

export type SteeringInsertion = {
  message: UIMessage
  anchorId: string
  position: Position
}

function textPart(part: UIMessage['parts'][number] | undefined): part is Extract<UIMessage['parts'][number], { type: 'text' | 'reasoning' }> {
  return part?.type === 'text' || part?.type === 'reasoning'
}

export function steeringInsertion(messages: UIMessage[], message: UIMessage): SteeringInsertion | undefined {
  const anchor = messages.at(-1)
  if (!anchor) return undefined
  const last = anchor.parts.at(-1)
  const position = anchor.role === 'assistant' && textPart(last)
    ? { index: anchor.parts.length - 1, offset: last.text.length }
    : { index: anchor.parts.length, offset: 0 }
  return { message, anchorId: anchor.id, position }
}

function sliceParts(parts: UIMessage['parts'], start: Position, end: Position): UIMessage['parts'] {
  const result: UIMessage['parts'] = []
  for (let index = start.index; index <= end.index && index < parts.length; index++) {
    const part = parts[index]!
    if (textPart(part)) {
      const from = index === start.index ? start.offset : 0
      const to = index === end.index ? end.offset : part.text.length
      if (to > from) result.push({ ...part, text: part.text.slice(from, to) })
    } else if (index < end.index) {
      result.push(part)
    }
  }
  return result
}

export function insertSteeringMessages(messages: UIMessage[], insertions: SteeringInsertion[]): UIMessage[] {
  const messageIds = new Set(messages.map(({ id }) => id))
  const pending = insertions.filter((entry) => !messageIds.has(entry.message.id))
  const result = messages.flatMap((message) => {
    const entries = pending.filter((entry) => entry.anchorId === message.id)
    if (!entries.length) return [message]
    if (message.role !== 'assistant') return [message, ...entries.map((entry) => entry.message)]
    const result: UIMessage[] = []
    let start = { index: 0, offset: 0 }
    let segment = 0
    for (const entry of entries) {
      const parts = sliceParts(message.parts, start, entry.position)
      if (parts.length) result.push({ ...message, id: segment++ === 0 ? message.id : `${message.id}-live-${segment}`, parts })
      result.push(entry.message)
      start = entry.position
    }
    const parts = sliceParts(message.parts, start, { index: message.parts.length, offset: 0 })
    if (parts.length) result.push({ ...message, id: segment === 0 ? message.id : `${message.id}-live-${segment + 1}`, parts })
    return result
  })
  return [...result, ...pending.filter((entry) => !messageIds.has(entry.anchorId)).map((entry) => entry.message)]
}
