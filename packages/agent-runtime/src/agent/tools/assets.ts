import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import type { AgentToolContext } from './registry.js'

const LIST_DESCRIPTION: LocalizedText = {
  'zh-CN': '按类型查询资产（布景图、形象图、分镜图、视频等），返回资产 ID 和可访问链接。',
  en: 'Query assets by type (set images, portraits, storyboard images, videos, etc.), returning asset IDs and accessible URLs.',
}

const READ_IMAGE_HINT: LocalizedText = {
  'zh-CN': '用 read_asset_image 按资产 ID 查看图片原图。',
  en: 'Use read_asset_image with an asset ID to view the original image.',
}

export function assetTools(ctx: AgentToolContext): Record<string, Tool> {
  const description = pick(LIST_DESCRIPTION, ctx.locale)
  return {
    list_assets: tool({
      description: ctx.readAssetImages ? `${description} ${pick(READ_IMAGE_HINT, ctx.locale)}` : description,
      inputSchema: z.object({
        id: z.string().min(1).optional(),
        type: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      execute: async (options) => ({ assets: await ctx.listAssets(options) }),
    }),
  }
}
