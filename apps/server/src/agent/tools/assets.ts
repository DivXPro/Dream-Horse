import { and, desc, eq } from 'drizzle-orm'
import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { assets } from '../../db/schema.js'
import { isAssetType } from '../../storage/assets.js'
import type { AgentToolContext } from './registry.js'

export function assetTools(ctx: AgentToolContext): Record<string, Tool> {
  return {
    list_assets: tool({
      description: '按类型查询资产(形象图/分镜图/视频等),返回 id 与可访问 url',
      inputSchema: z.object({
        type: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      execute: async ({ type, limit }) => {
        if (type !== undefined && !isAssetType(type)) {
          throw new Error(`unknown asset type "${type}"`)
        }
        const rows = await ctx.db
          .select()
          .from(assets)
          .where(
            type
              ? and(eq(assets.workspaceId, ctx.workspaceId), eq(assets.type, type as typeof assets.$inferSelect['type']))
              : eq(assets.workspaceId, ctx.workspaceId),
          )
          .orderBy(desc(assets.createdAt))
          .limit(limit ?? 20)
        return {
          assets: rows.map((r) => ({
            id: r.id,
            type: r.type,
            mimeType: r.mimeType,
            width: r.width,
            height: r.height,
            createdAt: r.createdAt,
            url: `/api/workspaces/${ctx.workspaceId}/assets/${r.id}`,
          })),
        }
      },
    }),
  }
}
