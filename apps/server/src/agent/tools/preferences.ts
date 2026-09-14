import { and, asc, eq, sql } from 'drizzle-orm'
import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { localPreferences } from '../../db/schema.js'
import type { AgentToolContext } from './registry.js'

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`)
}

export function preferenceTools(ctx: AgentToolContext): Record<string, Tool> {
  return {
    get_preferences: tool({
      description: '读取 workspace 键值偏好(如制片设置);prefix 用于按命名空间过滤',
      inputSchema: z.object({ prefix: z.string().optional() }),
      execute: async ({ prefix }) => {
        // Same LIKE semantics as the workspace preferences route:
        // % and _ in the prefix are literal, not wildcards.
        const conditions = [eq(localPreferences.workspaceId, ctx.workspaceId)]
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
      description: '写入一个 workspace 键值偏好(value 为任意 JSON)',
      inputSchema: z.object({ key: z.string().min(1).max(200), value: z.unknown() }),
      execute: async ({ key, value }) => {
        await ctx.db
          .insert(localPreferences)
          .values({ workspaceId: ctx.workspaceId, key, value })
          .onConflictDoUpdate({ target: [localPreferences.workspaceId, localPreferences.key], set: { value } })
        return { key, value }
      },
    }),
  }
}
