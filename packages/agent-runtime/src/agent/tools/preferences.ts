import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import type { AgentToolContext } from './registry.js'
import { apiValue } from './api.js'


const DESCRIPTIONS = {
  get_preferences: {
    'zh-CN': '读取 drama 键值偏好(如制片设置);prefix 用于按命名空间过滤',
    en: 'Read the drama key-value preferences (e.g. production settings); use prefix to filter by namespace.',
  },
  set_preference: {
    'zh-CN': '写入一个 drama 键值偏好(value 为任意 JSON)',
    en: 'Write one drama key-value preference (value is arbitrary JSON).',
  },
} satisfies Record<string, LocalizedText>

const desc = (name: keyof typeof DESCRIPTIONS, locale: AgentLocale) => pick(DESCRIPTIONS[name], locale)

export function preferenceTools(ctx: AgentToolContext): Record<string, Tool> {
  return {
    get_preferences: tool({
      description: desc('get_preferences', ctx.locale),
      inputSchema: z.object({ prefix: z.string().optional() }),
      execute: async ({ prefix }) => ({
        preferences: apiValue(await ctx.agentApi.listPreferences(prefix), ctx.locale),
      }),
    }),

    set_preference: tool({
      description: desc('set_preference', ctx.locale),
      inputSchema: z.object({ key: z.string().min(1).max(200), value: z.unknown() }),
      execute: async ({ key, value }) => {
        apiValue(await ctx.agentApi.setPreference(key, value), ctx.locale)
        return { key, value }
      },
    }),
  }
}
