import type { Tool } from 'ai'
import type { DramaContentLanguage } from '@dreamloom/script-core'
import type { Db } from '../../db/index.js'
import type { EventBus } from '../../realtime/event-bus.js'
import type { ObjectStorage } from '../../storage/types.js'
import type { ImageGenEnvConfig } from '../../imagegen/index.js'
import type { VideoGenEnvConfig } from '../../videogen/index.js'
import type { AgentAttachmentService } from '../attachments/service.js'
import type { AttachmentScope } from '../attachments/types.js'
import type { OcrManager } from '../attachments/ocr/manager.js'
import type { AgentApi } from './api.js'
import type { AgentLocale } from '../../i18n/locale.js'
import { assetTools } from './assets.js'
import { attachmentTools } from './attachments.js'
import { entityTools } from './entities.js'
import { generationTools } from './generation.js'
import { preferenceTools } from './preferences.js'
import { relationTools } from './relations.js'
import { clientScriptToolDeclarations } from './script.js'
import { skillTools } from './skills.js'
import { withToolMetadata } from './metadata.js'

export type AgentToolContext = {
  dramaId: string
  db: Db
  storage: ObjectStorage
  imageGen: ImageGenEnvConfig
  videoGen: VideoGenEnvConfig
  /** 当前请求的语言环境:决定工具 description 与错误文案的语言。 */
  locale: AgentLocale
  /** 剧目创作内容的语言:与界面/聊天语言分开,传给生成类工具。 */
  contentLanguage?: DramaContentLanguage
  /** 实体变更广播总线:生成类工具构造的 service 经它在回填后通知客户端。
   *  可选——不触碰生成链路的工具测试可省略;生产装配点(agent.ts)必传。 */
  events?: EventBus
  /** 应用 API 端口:新工具一律经它做业务操作(不直写库);
   *  见 agent/tools/api.ts——今天是 inject 适配器,拆分服务时换 HTTP 适配器。 */
  agentApi: AgentApi
  /** 当前会话的附件服务与作用域:只读附件工具(list/read)的访问入口。
   *  可选——不构造附件工具集的工具测试可省略;生产装配点(agent.ts)必传。 */
  attachmentContext?: { service: AgentAttachmentService; scope: AttachmentScope; ocr: OcrManager }
  agentSkillsDir?: URL
}

/**
 * All Dream Loom tools: server-executed tools (entities/generation/assets/preferences)
 * plus schema-only declarations for client-executed script tools (Task 7).
 */
export function buildAgentTools(ctx: AgentToolContext): Record<string, Tool> {
  return withToolMetadata({
    ...entityTools(ctx),
    ...generationTools(ctx),
    ...assetTools(ctx),
    ...preferenceTools(ctx),
    ...relationTools(ctx),
    ...skillTools(ctx.agentSkillsDir, ctx.locale),
    ...clientScriptToolDeclarations(ctx.locale),
    ...(ctx.attachmentContext ? attachmentTools({ ...ctx.attachmentContext, locale: ctx.locale }) : {}),
  })
}
