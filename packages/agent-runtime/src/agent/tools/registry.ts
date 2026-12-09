import type { Tool } from 'ai'
import type { CameraAgentExecutor, DramaContentLanguage } from '@dreamloom/script-core'
import type { AgentApi } from './api.js'
import type { AgentLocale } from '../../i18n/locale.js'
import { assetTools } from './assets.js'
import { attachmentTools } from './attachments.js'
import type { AttachmentToolContext } from './attachments.js'
import { cameraStudioTools } from './camera-studio.js'
import { entityTools } from './entities.js'
import { generationTools } from './generation.js'
import { interactiveTools } from './interactive.js'
import { preferenceTools } from './preferences.js'
import { relationTools } from './relations.js'
import { scriptTools } from './script.js'
import type { ScriptToolExecutor } from './script.js'
import { skillTools } from './skills.js'
import type { AgentCreativeSkillPaths, AgentPluginCapabilities } from '../skills.js'
import { withToolMetadata } from './metadata.js'

export type AssetCatalog = (options: { id?: string | undefined; type?: string | undefined; limit?: number | undefined }) => Promise<{
  id: string
  type: string
  mimeType: string
  width: number | null
  height: number | null
  createdAt: number
  url: string
}[]>

export type AgentToolContext = {
  /** 当前请求的语言环境:决定工具 description 与错误文案的语言。 */
  locale: AgentLocale
  /** 剧目创作内容的语言:与界面/聊天语言分开,传给生成类工具。 */
  contentLanguage?: DramaContentLanguage
  agentApi: AgentApi
  listAssets: AssetCatalog
  sessionId?: string
  executeScript?: ScriptToolExecutor
  interactive?: boolean
  autoStoryboard?: boolean
  cameraStudio?: CameraAgentExecutor
  cameraStudioEditorOnly?: boolean
  attachmentContext?: AttachmentToolContext
  agentSkillsDir?: URL
  creativeSkills?: AgentCreativeSkillPaths
  plugins?: AgentPluginCapabilities
  readAssetImages?: boolean
}

export function buildAgentTools(ctx: AgentToolContext): Record<string, Tool> {
  return withToolMetadata({
    ...entityTools(ctx),
    ...generationTools(ctx),
    ...assetTools(ctx),
    ...preferenceTools(ctx),
    ...relationTools(ctx),
    ...skillTools(ctx.agentSkillsDir, ctx.locale, ctx.creativeSkills, ctx.plugins?.skills),
    ...(ctx.executeScript ? scriptTools(ctx.executeScript, ctx.locale, ctx.autoStoryboard) : {}),
    ...(ctx.executeScript && ctx.interactive ? interactiveTools(ctx.executeScript, ctx.agentApi, ctx.locale) : {}),
    ...(ctx.attachmentContext
      ? attachmentTools({ ...ctx.attachmentContext, agentApi: ctx.agentApi, locale: ctx.locale })
      : {}),
    ...(ctx.cameraStudio ? cameraStudioTools(ctx.cameraStudio, ctx.locale, {
      ...(ctx.executeScript && { production: { agentApi: ctx.agentApi, executeScript: ctx.executeScript } }),
      ...(ctx.cameraStudioEditorOnly && { editorOnly: true }),
      ...(ctx.plugins?.tools.has('create_camera_studio_forma_model') && { forma: true }),
    }) : {}),
  })
}
