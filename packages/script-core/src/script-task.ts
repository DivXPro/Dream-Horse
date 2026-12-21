import { z } from 'zod'
import { workHeadingSchema } from './work-heading.js'

export const SCRIPT_TASK_CONTROL_TOOL = 'manage_script_task'
export const scriptTaskKindSchema = z.enum(['import', 'continue_translation', 'reorganize'])
export const scriptTaskEpisodeLabelSchema = z.string().trim().min(1).max(80)

const scriptTaskActivitySchema = z.enum([
  'read_attachment', 'read_script', 'create_scene', 'append_blocks',
  'move_block', 'update_block', 'update_block_range', 'delete_block',
])

export type ScriptTaskActivity = z.infer<typeof scriptTaskActivitySchema>

export function isScriptTaskActivity(name: string): name is ScriptTaskActivity {
  return scriptTaskActivitySchema.options.some((option) => option === name)
}

export function isScriptTaskRead(name: ScriptTaskActivity): boolean {
  return name === 'read_attachment' || name === 'read_script'
}

const taskCount = z.number().int().nonnegative()
const scriptTaskCountsSchema = z.object({
  scenes: taskCount,
  appendedBlocks: taskCount,
  moveOperations: taskCount,
  rewriteOperations: taskCount,
  deleteOperations: taskCount,
  failedCalls: taskCount,
  failedWriteCalls: taskCount,
})
export type ScriptTaskCounts = z.infer<typeof scriptTaskCountsSchema>

export function emptyScriptTaskCounts(): ScriptTaskCounts {
  return {
    scenes: 0, appendedBlocks: 0, moveOperations: 0, rewriteOperations: 0,
    deleteOperations: 0, failedCalls: 0, failedWriteCalls: 0,
  }
}

const taskPartId = z.string().min(1)
const scriptTaskPartSchema = z.object({
  type: z.literal('data-script-task'),
  id: taskPartId,
  data: z.object({
    kind: scriptTaskKindSchema,
    episodeLabel: scriptTaskEpisodeLabelSchema.optional(),
    title: workHeadingSchema.shape.title.optional(),
    startToolCallId: taskPartId,
    status: z.enum(['running', 'completed', 'completed_with_errors', 'incomplete']),
    currentTool: scriptTaskActivitySchema.optional(),
    activeCount: taskCount,
    counts: scriptTaskCountsSchema,
  }),
})
export type ScriptTaskPart = z.infer<typeof scriptTaskPartSchema>

const scriptTaskToolPartSchema = z.object({
  type: z.literal('data-script-task-tool'),
  id: taskPartId,
  data: z.object({ taskId: taskPartId }),
})
export type ScriptTaskToolPart = z.infer<typeof scriptTaskToolPartSchema>

export function parseScriptTaskPart(part: unknown): ScriptTaskPart | undefined {
  const parsed = scriptTaskPartSchema.safeParse(part)
  return parsed.success ? parsed.data : undefined
}

export function parseScriptTaskToolPart(part: unknown): ScriptTaskToolPart | undefined {
  const parsed = scriptTaskToolPartSchema.safeParse(part)
  return parsed.success ? parsed.data : undefined
}
