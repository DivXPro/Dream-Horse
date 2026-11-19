import { tool } from 'ai'
import type { Tool } from 'ai'
import { z } from 'zod'
import type { AgentLocale } from '../../i18n/locale.js'
import { pick } from '../../i18n/localized.js'
import type { LocalizedText } from '../../i18n/localized.js'
import type { AgentToolContext } from './registry.js'


const DESCRIPTIONS = {
  list_assets: {
    'zh-CN': '按类型查询资产(形象图/分镜图/视频等),返回 id 与可访问 url',
    en: 'Query assets by type (portraits/storyboard images/videos, etc.), returning their ids and accessible urls.',
  },
} satisfies Record<string, LocalizedText>

const toolDescription = (name: keyof typeof DESCRIPTIONS, locale: AgentLocale) => pick(DESCRIPTIONS[name], locale)

export function assetTools(ctx: AgentToolContext): Record<string, Tool> {
  return {
    list_assets: tool({
      description: toolDescription('list_assets', ctx.locale),
      inputSchema: z.object({
        type: z.string().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      }),
      execute: async (options) => ({ assets: await ctx.listAssets(options) }),
    }),
  }
}
