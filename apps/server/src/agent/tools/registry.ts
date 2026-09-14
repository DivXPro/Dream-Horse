import type { Tool } from 'ai'
import type { Db } from '../../db/index.js'
import type { ObjectStorage } from '../../storage/types.js'
import type { ImageGenEnvConfig } from '../../imagegen/index.js'
import type { VideoGenEnvConfig } from '../../videogen/index.js'
import { assetTools } from './assets.js'
import { entityTools } from './entities.js'
import { generationTools } from './generation.js'
import { preferenceTools } from './preferences.js'
import { clientScriptToolDeclarations } from './script.js'

export type AgentToolContext = {
  workspaceId: string
  db: Db
  storage: ObjectStorage
  imageGen: ImageGenEnvConfig
  videoGen: VideoGenEnvConfig
}

/**
 * All PI tools: server-executed tools (entities/generation/assets/preferences)
 * plus schema-only declarations for client-executed script tools (Task 7).
 */
export function buildAgentTools(ctx: AgentToolContext): Record<string, Tool> {
  return {
    ...entityTools(ctx),
    ...generationTools(ctx),
    ...assetTools(ctx),
    ...preferenceTools(ctx),
    ...clientScriptToolDeclarations(),
  }
}
