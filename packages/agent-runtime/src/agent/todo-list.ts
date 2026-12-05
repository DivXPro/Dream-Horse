import { todoListSchema } from '@dreamloom/script-core'
import type { TodoList } from '@dreamloom/script-core'
import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { pick } from '../i18n/localized.js'
import type { AgentLocale } from '../i18n/locale.js'

type TodoListSnapshot = { todos: TodoList }

export function buildTodoListPolicy(locale: AgentLocale): string {
  return pick({
    'zh-CN': `先用当前剧目和对话确定目标、对象和范围。若缺少关键信息，先问最少必要的问题。澄清轮不创建或更新任务计划，也不把待确认事项写成 Todo。
- 请求已明确且可执行、write_todos 可用时，满足任一条件就建清单：用户明确要求用 Todo 跟踪，任务有至少 3 个可独立验收的业务结果，或两个业务结果之间有明确依赖且需要分阶段核对。仅请求方案时直接给出方案。其余简单问答和单一结果的操作直接处理。
- 用对话语言按业务结果拆分，通常列 3–5 项。只有两个明确阶段时列两项。每项写清动作、对象和验收结果，按依赖排序。为同一结果查找、写入和回读通常合为一项。
- 开始第一项前提交完整清单，当前项为 in_progress，其余为 pending。同一时间最多一项 in_progress。根据实际工具结果或必要的回读确认完成后才标记 completed，并在同次更新中启动下一项可执行的工作。每次提交完整清单，沿用原 ID 并保留已完成项。范围变化时调整未完成项，状态和范围均未变化时跳过更新。
- 只要还有可执行的 Todo，就在本轮继续调用工具，直到完成并提交验收状态。失败后若仍可修复，保持 in_progress 并继续处理。若只剩等待本轮提交的生图任务回填，把验收项保留为未完成并说明正在等待，系统会在回填后接着执行本轮，无需反复查询状态。将其他确实无法继续的事项放回 pending，说明具体卡点和剩余工作。用户要求暂停时停止。`,
    en: `Use the current drama and conversation to identify the goal, subject, and scope. If essential information is missing, ask the minimum necessary question first. Do not create or update a task plan during a clarification turn or turn unresolved questions into todos.
- When the request is actionable and write_todos is available, create a list if the user explicitly asks to track execution with todos, the task has at least 3 independently verifiable outcomes, or two outcomes have a clear dependency that calls for a check between stages. If the user only asks for a proposed plan, provide it in the reply. Handle other simple answers and single-outcome actions directly.
- Write in the conversation language and group by business outcome, usually in 3–5 items. Use two items for two clear stages. Specify the action, subject, and result to verify for each item, and order items by dependency. Lookups, writes, and read-backs for the same outcome usually belong in one item.
- Submit the initial list before starting the first item. Set that item to in_progress and the rest to pending. Keep at most one item in_progress. Mark an item completed only after confirming it from actual tool results or any necessary read-back, and start the next actionable item in the same update. Always submit the full list, reuse item IDs, and retain completed items. Revise unfinished items if scope changes. Skip updates when status and scope are unchanged.
- Keep calling tools in the same turn while any todo is actionable, until the work is complete and its verified status is submitted. Keep a failed item in_progress and continue while recovery is possible. If the remaining work is waiting for images submitted in this turn, leave the review items open and report the wait. The system will continue this turn after backfill, so avoid repeated status queries. If an item has another blocker, return it to pending and explain the specific blocker and remaining work. Stop if the user asks to pause.`,
  }, locale)
}

export function createTodoListTool(locale: AgentLocale): Tool<TodoListSnapshot, TodoListSnapshot> {
  return tool({
    description: buildTodoListPolicy(locale),
    inputSchema: z.object({ todos: todoListSchema }),
    execute: ({ todos }) => ({ todos }),
  })
}
