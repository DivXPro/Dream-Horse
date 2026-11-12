import { and, asc, eq, sql } from 'drizzle-orm'
import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { localPreferences } from '../../db/schema.js'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import type { AgentToolContext } from './registry.js'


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

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

export function preferenceTools(ctx: AgentToolContext): Record<string, Tool> {
  return {
    get_preferences: tool({
      description: desc('get_preferences', ctx.locale),
      inputSchema: z.object({ prefix: z.string().optional() }),
      execute: async ({ prefix }) => {
        // Same LIKE semantics as the drama preferences route:
        // % and _ in the prefix are literal, not wildcards.
        const conditions = [eq(localPreferences.dramaId, ctx.dramaId)]
        if (prefix !== undefined) {
          conditions.push(
            sql`${localPreferences.key} LIKE ${`${escapeLikePattern(prefix)}%`} ESCAPE '\\'`,
          )
        }
        const rows = await ctx.db
          .select({ key: localPreferences.key, value: localPreferences.value })
          .from(localPreferences)
          .where(and(...conditions))
          .orderBy(asc(localPreferences.key))
        return { preferences: rows }
      },
    }),

    set_preference: tool({
      description: desc('set_preference', ctx.locale),
      inputSchema: z.object({ key: z.string().min(1).max(200), value: z.unknown() }),
      execute: async ({ key, value }) => {
        await ctx.db
          .insert(localPreferences)
          .values({ dramaId: ctx.dramaId, key, value })
          .onConflictDoUpdate({ target: [localPreferences.dramaId, localPreferences.key], set: { value } })
        return { key, value }
      },
    }),
  }
}
