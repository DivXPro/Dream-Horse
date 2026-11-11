import type { FileUIPart, ReasoningUIPart, TextUIPart, UIMessage } from 'ai'
import type { UIMessagePart } from 'ai'
import { toolImpactOf, type ToolPart } from './tool-presentation.js'

export type ActivityNode =
  | { kind: 'text'; part: TextUIPart; index: number; key: string }
  | { kind: 'file'; part: FileUIPart; index: number; key: string }
  | { kind: 'reasoning'; key: string; parts: ReasoningUIPart[] }
  | { kind: 'read-tools'; key: string; parts: ToolPart[] }
  | { kind: 'write-tool'; key: string; part: ToolPart }
  | { kind: 'unknown-tool'; key: string; part: ToolPart }
  | { kind: 'other'; part: UIMessage['parts'][number]; index: number; key: string }

function isToolPart(part: UIMessage['parts'][number]): boolean {
  return part.type.startsWith('tool-') || part.type === 'dynamic-tool'
}

/**
 * Turn one assistant message's parts into activity nodes without reordering.
 * Only adjacent parts of the same display category merge; text, files,
 * step-start, writes, unknown tools and unhandled data parts all end the
 * current reasoning/read group. `step-start` is a boundary, not a node.
 */
export function groupAssistantParts(message: UIMessage): ActivityNode[] {
  const nodes: ActivityNode[] = []
  let reasoning: ReasoningUIPart[] = []
  let reasoningStart = -1
  let reads: ToolPart[] = []
  let readsStart = -1

  const flushReasoning = () => {
    if (reasoning.length === 0) return
    nodes.push({ kind: 'reasoning', key: `${message.id}:reasoning:${reasoningStart}`, parts: reasoning })
    reasoning = []
    reasoningStart = -1
  }
  const flushReads = () => {
    if (reads.length === 0) return
    nodes.push({ kind: 'read-tools', key: `${message.id}:read:${readsStart}`, parts: reads })
    reads = []
    readsStart = -1
  }
  const flushAll = () => {
    flushReasoning()
    flushReads()
  }

  message.parts.forEach((part, index) => {
    if (part.type === 'reasoning') {
      flushReads()
      if (reasoning.length === 0) reasoningStart = index
      reasoning.push(part as ReasoningUIPart)
      return
    }
    if (part.type === 'step-start') {
      flushAll()
      return
    }
    if (part.type === 'text') {
      flushAll()
      nodes.push({ kind: 'text', part: part as TextUIPart, index, key: `${message.id}:text:${index}` })
      return
    }
    if (part.type === 'file') {
      flushAll()
      nodes.push({ kind: 'file', part: part as FileUIPart, index, key: `${message.id}:file:${index}` })
      return
    }
    if (isToolPart(part)) {
      const tool = part as unknown as ToolPart
      const impact = toolImpactOf(tool)
      if (impact === 'read') {
        flushReasoning()
        if (reads.length === 0) readsStart = index
        reads.push(tool)
        return
      }
      flushAll()
      nodes.push({
        kind: impact === 'write' ? 'write-tool' : 'unknown-tool',
        // Tool call ids are stable across input → output updates.
        key: `${message.id}:tool:${tool.toolCallId}`,
        part: tool,
      })
      return
    }
    // data-* / source / custom parts: keep the position visible to the
    // grouping algorithm, but the message list renders them as nothing.
    flushAll()
    nodes.push({ kind: 'other', part, index, key: `${message.id}:other:${index}` })
  })

  flushAll()
  return nodes
}
