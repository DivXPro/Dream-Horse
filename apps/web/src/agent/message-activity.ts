import type { FileUIPart, ReasoningUIPart, TextUIPart, UIMessage } from 'ai'
import type { UIMessagePart } from 'ai'
import { isScriptTaskActivity, parseDramaResourceRefPart, parseScriptTaskPart, parseScriptTaskToolPart, parseTodoListSnapshot, SCRIPT_TASK_CONTROL_TOOL, TODO_LIST_TOOL } from '@dreamloom/script-core'
import type { DramaResourceRefPart, ScriptTaskPart, TodoList } from '@dreamloom/script-core'
import { toolImpactOf, toolNameOf, type ToolPart } from './tool-presentation.js'

export type ActivityNode =
  | { kind: 'text'; part: TextUIPart; index: number; key: string }
  | { kind: 'file'; part: FileUIPart; index: number; key: string }
  | { kind: 'reasoning'; key: string; parts: ReasoningUIPart[] }
  | { kind: 'read-tools'; key: string; parts: ToolPart[] }
  | { kind: 'script-write-tools'; key: string; parts: ToolPart[] }
  | { kind: 'script-task'; key: string; task: ScriptTaskPart; parts: ToolPart[]; refsByCall: Map<string, DramaResourceRefPart[]> }
  | { kind: 'write-tool'; key: string; part: ToolPart }
  | { kind: 'unknown-tool'; key: string; part: ToolPart }
  | { kind: 'resource-refs'; key: string; parts: DramaResourceRefPart[] }
  | { kind: 'other'; part: UIMessage['parts'][number]; index: number; key: string }

function isToolPart(part: UIMessage['parts'][number]): boolean {
  return part.type.startsWith('tool-') || part.type === 'dynamic-tool'
}

function scriptWriteKind(name: string) {
  if (name === 'create_scene' || name === 'append_blocks') return 'import'
  if (name === 'move_block' || name === 'update_block' || name === 'update_block_range') return 'edit'
  return undefined
}

/**
 * The composer owns the current Todo List rather than the transcript. Read the
 * newest successful snapshot across the whole conversation so a fresh step
 * replaces older cards and failed attempts never clear the committed plan.
 */
export function latestTodoListSnapshot(messages: readonly UIMessage[]): TodoList | undefined {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex]
    if (!message) continue
    for (let partIndex = message.parts.length - 1; partIndex >= 0; partIndex -= 1) {
      const part = message.parts[partIndex]
      if (!part || !isToolPart(part)) continue
      const tool = part as unknown as ToolPart
      if (toolNameOf(tool) !== TODO_LIST_TOOL || tool.state !== 'output-available') continue
      const snapshot = parseTodoListSnapshot(tool.output)
      if (snapshot) return snapshot
    }
  }
  return undefined
}

/**
 * Turn one assistant message's parts into activity nodes without reordering.
 * Adjacent reasoning/read parts merge. Script import writes additionally merge
 * across step boundaries and intermediate reasoning; text, files, reads and
 * other tools end that import group. `step-start` is a boundary, not a node.
 */
export function groupAssistantParts(message: UIMessage): ActivityNode[] {
  const nodes: ActivityNode[] = []
  const tasks = new Map<string, Extract<ActivityNode, { kind: 'script-task' }>>()
  const taskLinks = new Map<string, string>()
  const toolNames = new Map<string, string>()
  for (const part of message.parts) {
    if (part.type === 'data-script-task') {
      const task = parseScriptTaskPart(part)
      if (task) tasks.set(task.id, { kind: 'script-task', key: `${message.id}:task:${task.id}`, task, parts: [], refsByCall: new Map() })
    } else if (part.type === 'data-script-task-tool') {
      const link = parseScriptTaskToolPart(part)
      if (link) taskLinks.set(link.id, link.data.taskId)
    } else if (isToolPart(part)) {
      const tool = part as unknown as ToolPart
      const name = toolNameOf(tool)
      toolNames.set(tool.toolCallId, name)
    }
  }
  const taskAnchors = new Map([...tasks.values()].map((node) => [node.task.data.startToolCallId, node]))
  const shownTasks = new Set<string>()
  const taskForCall = (toolCallId: string) => {
    const taskId = taskLinks.get(toolCallId)
    const toolName = toolNames.get(toolCallId)
    return taskId && toolName && isScriptTaskActivity(toolName) ? tasks.get(taskId) : undefined
  }
  let reasoning: ReasoningUIPart[] = []
  let reasoningStart = -1
  let reads: ToolPart[] = []
  let readsStart = -1
  let scriptGroupIndex = -1
  let scriptGroupKind: ReturnType<typeof scriptWriteKind>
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
    scriptGroupKind = undefined
  }
  const flushAll = () => {
    flushReasoning()
    flushReads()
    closeScriptGroup()
    flushRefs()
  }
  const placeTask = (node: Extract<ActivityNode, { kind: 'script-task' }>) => {
    if (shownTasks.has(node.task.id)) return
    shownTasks.add(node.task.id)
    flushAll()
    nodes.push(node)
  }

  message.parts.forEach((part, index) => {
    if (part.type === 'data-script-task') {
      const node = part.id ? tasks.get(part.id) : undefined
      if (node && toolNames.get(node.task.data.startToolCallId) !== SCRIPT_TASK_CONTROL_TOOL) placeTask(node)
      return
    }
    if (part.type === 'data-script-task-tool') return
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
        const { groupId, role } = parsed.data
        const origin = role === 'result' && groupId.startsWith('tool-result:') ? groupId.slice('tool-result:'.length) : undefined
        const taskNode = origin ? taskForCall(origin) : undefined
        if (taskNode && origin) {
          const taskRefs = taskNode.refsByCall.get(origin)
          if (taskRefs) taskRefs.push(parsed)
          else taskNode.refsByCall.set(origin, [parsed])
          return
        }
        flushReasoning()
        flushReads()
        closeScriptGroup()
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
      const name = toolNameOf(tool)
      if (name === TODO_LIST_TOOL) return
      if (name === SCRIPT_TASK_CONTROL_TOOL) {
        const node = taskAnchors.get(tool.toolCallId)
        if (node) placeTask(node)
        return
      }
      const taskNode = taskForCall(tool.toolCallId)
      if (taskNode) {
        taskNode.parts.push(tool)
        return
      }
      const writeKind = scriptWriteKind(name)
      if (writeKind) {
        if (scriptGroupKind !== writeKind) closeScriptGroup()
        const existing = nodes[scriptGroupIndex]
        if (existing?.kind === 'script-write-tools') {
          existing.parts.push(tool)
        } else {
          if (scriptGroupIndex < 0) flushReasoning()
          flushReads()
          flushRefs()
          scriptGroupIndex = nodes.length
          scriptGroupKind = writeKind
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
