import type { FileUIPart, ReasoningUIPart, TextUIPart, UIMessage } from 'ai'
import type { UIMessagePart } from 'ai'
import { parseDramaResourceRefPart } from '@dreamloom/script-core'
import type { DramaResourceRefPart } from '@dreamloom/script-core'
import { toolImpactOf, toolNameOf, type ToolPart } from './tool-presentation.js'

export type ActivityNode =
  | { kind: 'text'; part: TextUIPart; index: number; key: string }
  | { kind: 'file'; part: FileUIPart; index: number; key: string }
  | { kind: 'reasoning'; key: string; parts: ReasoningUIPart[] }
  | { kind: 'read-tools'; key: string; parts: ToolPart[] }
  | { kind: 'script-write-tools'; key: string; parts: ToolPart[] }
  | { kind: 'write-tool'; key: string; part: ToolPart }
  | { kind: 'unknown-tool'; key: string; part: ToolPart }
  | { kind: 'resource-refs'; key: string; parts: DramaResourceRefPart[] }
  | { kind: 'other'; part: UIMessage['parts'][number]; index: number; key: string }

function isToolPart(part: UIMessage['parts'][number]): boolean {
  return part.type.startsWith('tool-') || part.type === 'dynamic-tool'
}

function isScriptWriteTool(part: ToolPart): boolean {
  const name = toolNameOf(part)
  return name === 'create_scene' || name === 'append_blocks'
}

/**
 * Turn one assistant message's parts into activity nodes without reordering.
 * Adjacent reasoning/read parts merge. Script import writes additionally merge
 * across step boundaries and intermediate reasoning; text, files, reads and
 * other tools end that import group. `step-start` is a boundary, not a node.
 */
export function groupAssistantParts(message: UIMessage): ActivityNode[] {
  const nodes: ActivityNode[] = []
  let reasoning: ReasoningUIPart[] = []
  let reasoningStart = -1
  let reads: ToolPart[] = []
  let readsStart = -1
  let scriptGroupIndex = -1
  let refs: DramaResourceRefPart[] = []
  let refsGroupId: string | null = null
  let refsRole: DramaResourceRefPart['data']['role'] | null = null
  let refsStart = -1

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
  const flushRefs = () => {
    if (refs.length === 0) return
    nodes.push({
      kind: 'resource-refs',
      key: `${message.id}:resource-refs:${refsGroupId}:${refsRole}:${refsStart}`,
      parts: refs,
    })
    refs = []
    refsGroupId = null
    refsRole = null
    refsStart = -1
  }
  const closeScriptGroup = () => {
    if (scriptGroupIndex < 0) return
    const group = nodes[scriptGroupIndex]
    if (group?.kind === 'script-write-tools' && group.parts.length === 1) {
      const part = group.parts[0]!
      nodes[scriptGroupIndex] = { kind: 'write-tool', key: `${message.id}:tool:${part.toolCallId}`, part }
    }
    scriptGroupIndex = -1
  }
  const flushAll = () => {
    flushReasoning()
    flushReads()
    closeScriptGroup()
    flushRefs()
  }

  message.parts.forEach((part, index) => {
    if (part.type === 'reasoning') {
      flushReads()
      flushRefs()
      if (reasoning.length === 0) reasoningStart = index
      reasoning.push(part as ReasoningUIPart)
      return
    }
    if (part.type === 'step-start') {
      if (scriptGroupIndex < 0) flushAll()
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
    if (part.type === 'data-resource-ref') {
      const parsed = parseDramaResourceRefPart(part)
      if (parsed) {
        flushReasoning()
        flushReads()
        closeScriptGroup()
        const { groupId, role } = parsed.data
        if (refs.length > 0 && refsGroupId === groupId && refsRole === role) {
          refs.push(parsed)
        } else {
          flushRefs()
          refsGroupId = groupId
          refsRole = role
          refsStart = index
          refs = [parsed]
        }
        return
      }
    }
    if (isToolPart(part)) {
      const tool = part as unknown as ToolPart
      if (isScriptWriteTool(tool)) {
        const existing = nodes[scriptGroupIndex]
        if (existing?.kind === 'script-write-tools') {
          existing.parts.push(tool)
        } else {
          if (scriptGroupIndex < 0) flushReasoning()
          flushReads()
          flushRefs()
          scriptGroupIndex = nodes.length
          nodes.push({ kind: 'script-write-tools', key: `${message.id}:script-write:${tool.toolCallId}`, parts: [tool] })
        }
        return
      }
      const impact = toolImpactOf(tool)
      if (impact === 'read') {
        flushReasoning()
        closeScriptGroup()
        flushRefs()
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
