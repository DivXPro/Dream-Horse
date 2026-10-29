import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'
import { createDb } from './db/index.js'
import type { Db } from './db/index.js'
import { ensureLocalUser } from './identity.js'
import { registerTenancyHook } from './tenancy.js'
import { workspaceRoutes } from './routes/workspace.js'
import { stageRoutes } from './routes/stage.js'
import { stageLibraryRoutes } from './routes/stageLibrary.js'
import { entityRoutes } from './routes/entities.js'
import { assetRoutes } from './routes/assets.js'
import { imageGenRoutes } from './routes/imagegen.js'
import { videoGenRoutes } from './routes/videogen.js'
import { videoGenResourceRoutes } from './routes/videoGenResources.js'
import { agentRoutes } from './routes/agent.js'
import { agentAttachmentRoutes } from './routes/agentAttachments.js'
import { AgentAttachmentService } from './agent/attachments/service.js'
import { DEFAULT_AGENT_ATTACHMENT_LIMITS } from './agent/attachments/config.js'
import type { AgentAttachmentLimits } from './agent/attachments/types.js'
import { eventRoutes } from './routes/events.js'
import { createEventBus } from './realtime/event-bus.js'
import type { EventBus } from './realtime/event-bus.js'
import { DEFAULT_PRESIGN_TTL_SECONDS } from './storage/index.js'
import type { ObjectStorage } from './storage/types.js'
import { reconcileStageReferenceCaches } from './stage/blobs.js'
import { recoverStageCloneGroups } from './stage/publishing.js'
import type { ImageGenEnvConfig } from './imagegen/index.js'
import type { VideoGenEnvConfig } from './videogen/index.js'
import type { AgentLlmEnvConfig } from './agent/llm/index.js'

export type BuildServerOptions = {
  dbPath: string
  assetStorage: ObjectStorage
  migrationsFolder?: string
  /**
   * Presigned GET URL lifetime in seconds when the storage backend signs
   * (S3); local disk never signs, so this is inert there. Defaults to
   * {@link DEFAULT_PRESIGN_TTL_SECONDS}.
   */
  presignTtlSeconds?: number
  /** Image-gen provider registry; defaults to an empty, unconfigured registry. */
  imageGen?: ImageGenEnvConfig
  /** Video-gen provider registry; defaults to an empty, unconfigured registry. */
  videoGen?: VideoGenEnvConfig
  /** Agent LLM provider registry; defaults to an empty, unconfigured registry. */
  agentLlm?: AgentLlmEnvConfig
  /**
   * Multipart upload cap in bytes (default 20 MiB — @fastify/multipart's
   * built-in default is 1 MiB, too small for avatars/location images).
   * Overridable so tests can exercise the oversize path with small buffers.
   */
  maxUploadBytes?: number
  /**
   * Agent session attachment limits (file size, per-message count, per-session
   * quota, inline-text cap). Defaults to {@link DEFAULT_AGENT_ATTACHMENT_LIMITS}.
   */
  agentAttachmentLimits?: AgentAttachmentLimits
}

declare module 'fastify' {
  interface FastifyInstance {
    db: Db
    storage: ObjectStorage
    presignTtlSeconds: number
    imageGen: ImageGenEnvConfig
    videoGen: VideoGenEnvConfig
    agentLlm: AgentLlmEnvConfig
    agentAttachments: AgentAttachmentService
    events: EventBus
  }
}

export const DEFAULT_MAX_UPLOAD_BYTES = 20 * 1024 * 1024

export async function buildServer(opts: BuildServerOptions): Promise<FastifyInstance> {
  const migrationsFolder =
    opts.migrationsFolder ?? new URL('../drizzle', import.meta.url).pathname
  const db = createDb(opts.dbPath, migrationsFolder)
  // 单机形态的隐式身份:所有工作区归属列落固定本地用户。
  await ensureLocalUser(db)
  // bodyLimit 10 MiB: the agent chat client re-sends the full transcript on
  // every turn, so long sessions easily exceed Fastify's 1 MiB default (413).
  const app = Fastify({ logger: false, bodyLimit: 10 * 1024 * 1024 })
  await app.register(multipart, {
    limits: { fileSize: opts.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES },
  })
  app.decorate('db', db)
  app.decorate('storage', opts.assetStorage)
  app.decorate('presignTtlSeconds', opts.presignTtlSeconds ?? DEFAULT_PRESIGN_TTL_SECONDS)
  app.decorate('imageGen', opts.imageGen ?? { providers: new Map() })
  app.decorate('videoGen', opts.videoGen ?? { providers: new Map() })
  app.decorate('agentLlm', opts.agentLlm ?? { providers: new Map() })
  app.decorate('agentAttachments', new AgentAttachmentService({
    db,
    storage: opts.assetStorage,
    presignTtlSeconds: opts.presignTtlSeconds ?? DEFAULT_PRESIGN_TTL_SECONDS,
    limits: opts.agentAttachmentLimits ?? DEFAULT_AGENT_ATTACHMENT_LIMITS,
  }))
  app.decorate('events', createEventBus())
  app.get('/api/health', async () => ({ ok: true }))
  // 工作区注册校验 + 身份挂载(对所有 /api/workspaces/:workspaceId 路由,
  // 含 AgentApi 的 inject 调用);须在业务路由注册之前挂上。
  registerTenancyHook(app, db)
  await app.register(workspaceRoutes)
  await app.register(stageRoutes)
  await app.register(stageLibraryRoutes)
  await app.register(entityRoutes)
  await app.register(assetRoutes)
  await app.register(eventRoutes)
  await app.register(imageGenRoutes)
  await app.register(videoGenRoutes)
  await app.register(videoGenResourceRoutes)
  await app.register(agentAttachmentRoutes)
  await app.register(agentRoutes)
  await recoverStageCloneGroups(db)
  await reconcileStageReferenceCaches(db)
  return app
}
