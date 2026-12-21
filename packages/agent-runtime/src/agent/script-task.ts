import {
  createId,
  emptyScriptTaskCounts,
  isScriptTaskActivity,
  isScriptTaskRead,
  parseScriptTaskPart,
  parseScriptTaskToolPart,
  scriptTaskEpisodeLabelSchema,
  scriptTaskKindSchema,
  workHeadingSchema,
} from '@dreamloom/script-core'
import type { ScriptTaskActivity, ScriptTaskCounts, ScriptTaskPart, ScriptTaskToolPart } from '@dreamloom/script-core'
import { tool } from 'ai'
import type { Tool, UIMessage, UIMessageChunk } from 'ai'
import { z } from 'zod'
import { pick } from '../i18n/localized.js'
import type { AgentLocale } from '../i18n/locale.js'
import { ScriptCommandError } from './script-commands.js'
import type { AttachmentReadProgress } from './tools/attachments.js'

const inputSchema = z.object({
  action: z.enum(['start', 'finish']),
  kind: scriptTaskKindSchema.optional(),
  episodeLabel: scriptTaskEpisodeLabelSchema.optional(),
  title: workHeadingSchema.shape.title.optional(),
  sourceAttachmentIds: z.array(z.string().min(1)).min(1).optional(),
  taskId: z.string().min(1).optional(),
})
const attachmentProgressSchema = z.object({
  attachmentId: z.string(),
  range: z.object({ end: z.number() }).optional(),
  totalChars: z.number().optional(),
  failedPages: z.array(z.number()).optional(),
})

type TaskData = ScriptTaskPart['data']
type TaskPart = ScriptTaskPart | ScriptTaskToolPart
type ScriptTaskTurn = {
  tool: Tool<z.infer<typeof inputSchema>, { taskId: string }>
  importAttachmentReads(): Map<string, AttachmentReadProgress> | undefined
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
  if (failed || output?.error || (name === 'read_attachment' && typeof output?.code === 'string')) {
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

export function createScriptTaskTurn(
  locale: AgentLocale,
  attachedSourceIds: readonly string[] = [],
  savedParts: UIMessage['parts'] = [],
): ScriptTaskTurn {
  const savedTask = savedParts.map(parseScriptTaskPart).find((part) => part !== undefined)
  let task: { id: string; startToolCallId: string; kind: TaskData['kind']; episodeLabel?: string; title?: string } | undefined = savedTask && {
    id: savedTask.id,
    startToolCallId: savedTask.data.startToolCallId,
    kind: savedTask.data.kind,
    ...(savedTask.data.title && { title: savedTask.data.title }),
    ...(savedTask.data.episodeLabel ? { episodeLabel: savedTask.data.episodeLabel } : {}),
  }
  let finishToolCallId: string | undefined
  let status: TaskData['status'] | undefined = savedTask?.data.status === 'incomplete' ? 'running' : savedTask?.data.status
  let finishReceived = status === 'completed' || status === 'completed_with_errors'
  const active = new Map<string, ScriptTaskActivity>()
  const links = new Map<string, ScriptTaskToolPart>()
  const counts = savedTask ? { ...savedTask.data.counts } : emptyScriptTaskCounts()
  const attachmentReads = new Map<string, AttachmentReadProgress>()
  for (const part of savedParts) {
    const link = parseScriptTaskToolPart(part)
    if (link && link.data.taskId === task?.id) links.set(link.id, link)
    if (task?.kind !== 'import') continue
    if (part.type === 'tool-manage_script_task' && part.toolCallId === task.startToolCallId) {
      const input = inputSchema.safeParse(part.input)
      for (const id of (input.success ? input.data.sourceAttachmentIds : undefined) ?? attachedSourceIds) {
        attachmentReads.set(id, { offset: 0 })
      }
    }
    if (part.type === 'tool-read_attachment' && part.state === 'output-available' && links.has(part.toolCallId)) {
      const result = attachmentProgressSchema.safeParse(part.output)
      if (!result.success) continue
      const { attachmentId, range, totalChars, failedPages } = result.data
      const progress = attachmentReads.get(attachmentId) ?? { offset: 0 }
      if (range) progress.offset = range.end
      if (totalChars !== undefined) progress.totalChars = totalChars
      if (failedPages !== undefined) progress.failedPages = failedPages
      attachmentReads.set(attachmentId, progress)
    }
  }

  function unfinishedAttachments(): string[] {
    return Array.from(attachmentReads, ([id, { offset, totalChars, failedPages }]) => {
      if (failedPages?.length) {
        return pick({
          'zh-CN': `${id}（第 ${failedPages.join('、')} 页未能识别）`,
          en: `${id} (unrecognized pages: ${failedPages.join(', ')})`,
        }, locale)
      }
      if (totalChars === undefined || offset < totalChars) {
        return pick({
          'zh-CN': `${id}（下一个未读位置 ${offset}）`,
          en: `${id} (next unread offset ${offset})`,
        }, locale)
      }
      return ''
    }).filter(Boolean)
  }

  const control = tool({
    description: pick({
      'zh-CN': '用一张执行卡跟踪剧本导入、批量续译或跨场整理。先单独调用 start，传入 kind，并用 title 简述具体工作，例如「续译渡口重逢的三场戏」，可另传剧集标题，等待 taskId 后再读稿和写入。导入默认完整读取当前消息里的 PDF 和需分段的文本附件。若用户只选了其中一些附件，或指定了历史附件，用 sourceAttachmentIds 列出全部导入源。完成后单独调用 finish 并传入 taskId。普通读取、单处修改和分镜制作无需开启任务。',
      en: 'Track a script import, translation, or multi-scene reorganization. Call start alone with kind, a short public title naming the work (e.g. “Translate the three ferry reunion scenes”), and an optional episode label, then wait for its taskId before reading or writing. Full imports default to the PDFs and text attachments requiring chunked reads in the current message. Set sourceAttachmentIds to the full list of sources if the user selected specific attachments or files from earlier messages. Call finish alone with taskId after all work is done. Skip for standalone reads, single edits, and storyboard work.',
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
          ...(input.title && { title: input.title }),
          ...(input.episodeLabel ? { episodeLabel: input.episodeLabel } : {}),
        }
        if (input.kind === 'import') {
          for (const id of input.sourceAttachmentIds ?? attachedSourceIds) attachmentReads.set(id, { offset: 0 })
        }
        return { taskId: task.id }
      }
      if (!task || task.id !== input.taskId || finishToolCallId || finishReceived) {
        throw new ScriptCommandError('No open script task matches this task ID.')
      }
      const unfinished = unfinishedAttachments()
      if (unfinished.length > 0) {
        throw new ScriptCommandError(pick({
          'zh-CN': `附件尚未完整读取。请继续读取 ${unfinished.join('、')}，如无法读取，请说明原因并保留未完成状态。`,
          en: `Attachments are not fully read. Continue reading ${unfinished.join(', ')}. If a source cannot be read, report the reason and leave the task incomplete.`,
        }, locale))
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
        if (unfinishedAttachments().length > 0) {
          finishToolCallId = undefined
          finishReceived = false
          return []
        }
        status = counts.failedCalls > 0 ? 'completed_with_errors' : 'completed'
        return summary()
      default:
        return []
    }
  }

  return {
    tool: control,
    importAttachmentReads: () => task?.kind === 'import' && (status === undefined || status === 'running')
      ? attachmentReads
      : undefined,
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
    const replacedIds = new Set(taskParts.map(({ id }) => id))
    const parts = message.parts.filter((part) =>
      (part.type !== 'data-script-task' && part.type !== 'data-script-task-tool') ||
      !('id' in part && typeof part.id === 'string' && replacedIds.has(part.id)),
    )
    const start = parts.findIndex((part) => 'toolCallId' in part && part.toolCallId === task.data.startToolCallId)
    return {
      ...message,
      parts: [...parts.slice(0, start + 1), ...taskParts, ...parts.slice(start + 1)],
    }
  })
}
