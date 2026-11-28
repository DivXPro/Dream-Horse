import { todoListSchema } from '@dreamloom/script-core'
import type { TodoList } from '@dreamloom/script-core'
import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { pick } from '../i18n/localized.js'
import type { AgentLocale } from '../i18n/locale.js'

type TodoListSnapshot = { todos: TodoList }

export function createTodoListTool(locale: AgentLocale): Tool<TodoListSnapshot, TodoListSnapshot> {
  return tool({
    description: pick({
      'zh-CN': '创建或更新当前回复的任务计划。多步骤任务开始前，用对话语言建立简短清单，按业务成果分项。每完成一项就提交完整清单，沿用原 ID 并保留已完成项。同一时间最多一项为 in_progress。确认该项工作完成后才标记 completed，涉及工具的工作以工具结果为准。简单问答和单步任务无需清单。',
      en: 'Create or update the task plan for this reply. Before multi-step work, create a short plan in the conversation language using meaningful outcomes. After finishing an item, submit the whole list with stable IDs and retain completed items. Keep at most one item in_progress. Mark work completed only when confirmed, using the actual results for tool-driven work. Skip this tool for simple answers and single-step tasks.',
    }, locale),
    inputSchema: z.object({ todos: todoListSchema }),
    execute: ({ todos }) => ({ todos }),
  })
}
