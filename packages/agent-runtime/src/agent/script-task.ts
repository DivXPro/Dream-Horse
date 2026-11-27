import {
  createId,
  emptyScriptTaskCounts,
  isScriptTaskActivity,
  isScriptTaskRead,
  scriptTaskEpisodeLabelSchema,
  scriptTaskKindSchema,
} from '@dreamloom/script-core'
import type { ScriptTaskActivity, ScriptTaskCounts, ScriptTaskPart, ScriptTaskToolPart } from '@dreamloom/script-core'
import { tool } from 'ai'
import type { Tool, UIMessage, UIMessageChunk } from 'ai'
import { z } from 'zod'
import { pick } from '../i18n/localized.js'
import type { AgentLocale } from '../i18n/locale.js'
import { ScriptCommandError } from './script-commands.js'

const inputSchema = z.object({
  action: z.enum(['start', 'finish']),
  kind: scriptTaskKindSchema.optional(),
  episodeLabel: scriptTaskEpisodeLabelSchema.optional(),
  taskId: z.string().min(1).optional(),
})

type TaskData = ScriptTaskPart['data']
type TaskPart = ScriptTaskPart | ScriptTaskToolPart
type ScriptTaskTurn = {
  tool: Tool<z.infer<typeof inputSchema>, { taskId: string }>
  started(): boolean
  observe(chunk: UIMessageChunk): TaskPart[]
  interrupt(): ScriptTaskPart[]
  transcriptParts(): TaskPart[]
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

function countResult(counts: ScriptTaskCounts, name: ScriptTaskActivity, result: unknown, failed: boolean) {
  const output = asRecord(result)
  if (failed || output?.error) {
    counts.failedCalls++
    if (!isScriptTaskRead(name)) counts.failedWriteCalls++
    return
  }
  switch (name) {
    case 'create_scene':
      if (typeof output?.sceneId === 'string') counts.scenes++
      return
    case 'append_blocks':
      if (Array.isArray(output?.blockIds)) counts.appendedBlocks += output.blockIds.length
      return
    case 'move_block':
      if (output?.moved === true) counts.moveOperations++
      return
    case 'update_block':
    case 'update_block_range':
      if (output?.updated === true) counts.rewriteOperations++
      return
    case 'delete_block':
      if (output?.deleted === true) counts.deleteOperations++
  }
}

export function createScriptTaskTurn(locale: AgentLocale): ScriptTaskTurn {
  let task: { id: string; startToolCallId: string; kind: TaskData['kind']; episodeLabel?: string } | undefined
  let finishToolCallId: string | undefined
  let finishReceived = false
  let status: TaskData['status'] | undefined
  const active = new Map<string, ScriptTaskActivity>()
  const links = new Map<string, ScriptTaskToolPart>()
  const counts = emptyScriptTaskCounts()

  const control = tool({
    description: pick({
      'zh-CN': '用一张执行卡跟踪剧本导入、批量续译或跨场整理。确定需要批量落稿时，先单独调用 start，传入 kind 和可选的剧集标题，等待 taskId 后再读稿和写入。完成全部业务操作后，单独调用 finish 并传入 taskId。普通读取、单处修改和分镜制作无需开启任务。',
      en: 'Track a script import, translation, or multi-scene reorganization in one activity card. Once batch edits are needed, call start alone with kind and an optional episode label, then wait for its taskId before reading or writing. Call finish alone with that taskId after all work is done. Skip for standalone reads, single edits, and storyboard work.',
    }, locale),
    inputSchema,
    execute: (input, { toolCallId }) => {
      if (input.action === 'start') {
        if (task) throw new ScriptCommandError('A script task already exists for this reply.')
        if (!input.kind) throw new ScriptCommandError('Starting a script task requires a task kind.')
        task = {
          id: createId('task'),
          startToolCallId: toolCallId,
          kind: input.kind,
          ...(input.episodeLabel ? { episodeLabel: input.episodeLabel } : {}),
        }
        return { taskId: task.id }
      }
      if (!task || task.id !== input.taskId || finishToolCallId) {
        throw new ScriptCommandError('No open script task matches this task ID.')
      }
      finishToolCallId = toolCallId
      return { taskId: task.id }
    },
  })

  function snapshot(): ScriptTaskPart | undefined {
    if (!task || !status) return undefined
    const { id, ...data } = task
    const currentTool = active.values().next().value
    return {
      type: 'data-script-task',
      id,
      data: { ...data, status, activeCount: active.size, ...(currentTool ? { currentTool } : {}), counts: { ...counts } },
    }
  }

  function summary(): ScriptTaskPart[] {
    const part = snapshot()
    return part ? [part] : []
  }

  function startCall(toolCallId: string, toolName: string): ScriptTaskToolPart | undefined {
    if (!task || !isScriptTaskActivity(toolName) || links.has(toolCallId)) return undefined
    const link: ScriptTaskToolPart = { type: 'data-script-task-tool', id: toolCallId, data: { taskId: task.id } }
    links.set(toolCallId, link)
    active.set(toolCallId, toolName)
    return link
  }

  function endCall(toolCallId: string, result: unknown, failed: boolean): boolean {
    const name = active.get(toolCallId)
    if (!name) return false
    active.delete(toolCallId)
    countResult(counts, name, result, failed)
    return true
  }

  function observe(chunk: UIMessageChunk): TaskPart[] {
    if (chunk.type === 'tool-output-available' && !chunk.preliminary) {
      if (chunk.toolCallId === task?.startToolCallId && !status) {
        status = 'running'
        return summary()
      }
      if (chunk.toolCallId === finishToolCallId) finishReceived = true
    }
    if (status !== 'running') return []

    switch (chunk.type) {
      case 'tool-input-start':
      case 'tool-input-available': {
        const link = startCall(chunk.toolCallId, chunk.toolName)
        return link ? [link, ...summary()] : []
      }
      case 'tool-input-error': {
        const link = startCall(chunk.toolCallId, chunk.toolName)
        return endCall(chunk.toolCallId, undefined, true) ? (link ? [link, ...summary()] : summary()) : []
      }
      case 'tool-output-available':
        return !chunk.preliminary && endCall(chunk.toolCallId, chunk.output, false) ? summary() : []
      case 'tool-output-error':
      case 'tool-output-denied':
        return endCall(chunk.toolCallId, undefined, true) ? summary() : []
      case 'finish-step':
        if (!finishReceived || active.size > 0) return []
        status = counts.failedCalls > 0 ? 'completed_with_errors' : 'completed'
        return summary()
      default:
        return []
    }
  }

  return {
    tool: control,
    started: () => task !== undefined,
    observe,
    interrupt() {
      if (status !== 'running') return []
      status = 'incomplete'
      active.clear()
      return summary()
    },
    transcriptParts: (): TaskPart[] => [...summary(), ...links.values()],
  }
}

export function attachScriptTaskToTranscript(messages: UIMessage[], responseId: string, taskParts: TaskPart[]): UIMessage[] {
  const task = taskParts.find((part) => part.type === 'data-script-task')
  if (!task) return messages
  return messages.map((message) => {
    if (message.id !== responseId || message.role !== 'assistant') return message
    const start = message.parts.findIndex((part) => 'toolCallId' in part && part.toolCallId === task.data.startToolCallId)
    return {
      ...message,
      parts: [...message.parts.slice(0, start + 1), ...taskParts, ...message.parts.slice(start + 1)],
    }
  })
}
