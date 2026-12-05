import type { FileUIPart, ReasoningUIPart, TextUIPart, UIMessage } from 'ai'
import { isScriptTaskActivity, parseDramaResourceRefPart, parseScriptTaskPart, parseScriptTaskToolPart, parseTodoListSnapshot, SCRIPT_TASK_CONTROL_TOOL, TODO_LIST_TOOL } from '@dreamloom/script-core'
import type { DramaResourceRefPart, ScriptTaskPart, TodoList } from '@dreamloom/script-core'
import { toolImpactOf, toolMetadataOf, toolNameOf, type ToolPart } from './tool-presentation.js'

type WriteToolGroup = {
  kind: 'script-write-tools' | 'camera-studio-write-tools' | 'interactive-write-tools'
  key: string
  parts: ToolPart[]
}

export type ActivityNode =
  | { kind: 'text'; part: TextUIPart; index: number; key: string }
  | { kind: 'file'; part: FileUIPart; index: number; key: string }
  | { kind: 'reasoning'; key: string; parts: ReasoningUIPart[] }
  | { kind: 'read-tools'; key: string; parts: ToolPart[] }
  | WriteToolGroup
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

const CAMERA_STUDIO_WRITE_TOOLS: ReadonlySet<string> = new Set([
  'edit_camera_studio_stage',
  'create_camera_studio_forma_model',
  'add_camera_studio_camera',
  'update_camera_studio_camera',
  'activate_camera_studio_camera',
])

type WriteToolGroupKind = 'script-import' | 'script-edit' | 'camera-studio' | 'interactive'

function writeToolGroupKind(part: ToolPart): WriteToolGroupKind | undefined {
  const name = toolNameOf(part)
  const scriptKind = scriptWriteKind(name)
  if (scriptKind) return `script-${scriptKind}` as const
  if (CAMERA_STUDIO_WRITE_TOOLS.has(name)) return 'camera-studio'
  const metadata = toolMetadataOf(part)
  return metadata?.impact === 'write' && metadata.resource?.startsWith('interactive-')
    ? 'interactive'
    : undefined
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
 * Adjacent reasoning/read parts merge. Script writes, Camera Studio edits, and
 * interactive-film edits additionally merge across step boundaries and
 * intermediate reasoning; text, files, reads and other tools end those groups.
 * `step-start` is a boundary, not a node.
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
  let writeGroup: { index: number; kind: WriteToolGroupKind; node: WriteToolGroup } | undefined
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
  const closeWriteGroup = () => {
    if (writeGroup?.node.parts.length === 1 && writeGroup.kind !== 'interactive') {
      const part = writeGroup.node.parts[0]!
      nodes[writeGroup.index] = { kind: 'write-tool', key: `${message.id}:tool:${part.toolCallId}`, part }
    }
    writeGroup = undefined
  }
  const flushAll = () => {
    flushReasoning()
    flushReads()
    closeWriteGroup()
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
      if (!writeGroup) flushAll()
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
        closeWriteGroup()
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
      const groupKind = writeToolGroupKind(tool)
      if (groupKind) {
        if (writeGroup?.kind === groupKind) {
          writeGroup.node.parts.push(tool)
        } else {
          flushAll()
          const prefix = groupKind === 'script-import' || groupKind === 'script-edit' ? 'script' : groupKind
          const node: WriteToolGroup = {
            kind: `${prefix}-write-tools`,
            key: `${message.id}:${prefix}-write:${tool.toolCallId}`,
            parts: [tool],
          }
          writeGroup = { index: nodes.length, kind: groupKind, node }
          nodes.push(node)
        }
        return
      }
      const impact = toolImpactOf(tool)
      if (impact === 'read') {
        flushReasoning()
        closeWriteGroup()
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
