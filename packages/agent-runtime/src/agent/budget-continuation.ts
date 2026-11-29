import { pick } from '../i18n/localized.js'
import type { AgentLocale } from '../i18n/locale.js'

export function buildBudgetContinuationDirective(locale: AgentLocale): string {
  return pick({
    'zh-CN': `本轮是上一轮达到步数上限后的继续执行。根据会话中的原始请求和工具结果接着做。若已有 Todo 清单，从未完成的 pending 或 in_progress 项继续，沿用原清单。先核对会受到上轮编辑影响的当前状态，避免重复已完成的工作。
- 全部完成后更新已有的 Todo 清单并简要总结。
- 如果仍有事项受阻，说明具体卡点，并将对应的 Todo 放回 pending。`,
    en: `This turn continues after the previous turn reached its step budget. Continue from the original request and tool results in the conversation. If a Todo list exists, resume the unfinished pending or in_progress items using that list. Recheck any state affected by the previous edits to avoid repeating completed work.
- When everything is complete, update the existing Todo list and summarize the result.
- If work remains blocked, explain the specific blocker and return its Todo to pending.`,
  }, locale)
}
