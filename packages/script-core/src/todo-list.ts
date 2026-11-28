import { z } from 'zod'

export const TODO_LIST_TOOL = 'write_todos'

const todoItemSchema = z.object({
  id: z.string().trim().min(1).max(80),
  content: z.string().trim().min(1).max(500),
  status: z.enum(['pending', 'in_progress', 'completed']),
})

export const todoListSchema = z.array(todoItemSchema)
  .min(1)
  .max(50)
  .refine(
    (todos) => new Set(todos.map(({ id }) => id)).size === todos.length,
    { message: 'Todo IDs must be unique' },
  )
  .refine(
    (todos) => todos.filter(({ status }) => status === 'in_progress').length <= 1,
    { message: 'At most one todo can be in progress' },
  )

export type TodoList = z.infer<typeof todoListSchema>

export function parseTodoListSnapshot(output: unknown): TodoList | undefined {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return undefined
  const parsed = todoListSchema.safeParse((output as Record<string, unknown>)['todos'])
  return parsed.success ? parsed.data : undefined
}
