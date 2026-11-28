import { describe, expect, test } from 'vitest'
import { buildAgentSystemPrompt } from '../src/agent/prompt.js'
import { buildTodoListPolicy, createTodoListTool } from '../src/agent/todo-list.js'

describe('Todo List policy', () => {
  test.each(['zh-CN', 'en'] as const)('%s forbids planning during clarification', (locale) => {
    const policy = buildTodoListPolicy(locale)
    const description = createTodoListTool(locale).description ?? ''

    expect(policy).toMatch(locale === 'zh-CN' ? /澄清轮不创建/ : /clarification turn/i)
    expect(description).toContain(policy)
  })

  test.each([
    {
      locale: 'zh-CN',
      triggers: ['用户明确要求用 Todo 跟踪', '至少 3 个可独立验收的业务结果', '两个业务结果之间有明确依赖'],
      lifecycle: ['按业务结果拆分', '开始第一项前', '提交完整清单', '沿用原 ID', '实际工具结果', '放回 pending'],
    },
    {
      locale: 'en',
      triggers: ['explicitly asks to track', 'at least 3 independently verifiable outcomes', 'two outcomes have a clear dependency'],
      lifecycle: ['group by business outcome', 'before starting the first item', 'submit the full list', 'reuse item IDs', 'actual tool results', 'return it to pending'],
    },
  ] as const)('$locale shares planning thresholds and lifecycle rules with the model', ({ locale, triggers, lifecycle }) => {
    const policy = buildTodoListPolicy(locale)

    for (const rule of [...triggers, ...lifecycle]) expect(policy).toContain(rule)
    expect(buildAgentSystemPrompt(undefined, locale)).toContain(policy)
    expect(createTodoListTool(locale).description).toContain(policy)
  })

  test('unsupported UI languages fall back to the English policy', () => {
    expect(buildTodoListPolicy('ja')).toBe(buildTodoListPolicy('en'))
  })
})
