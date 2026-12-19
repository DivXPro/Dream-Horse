import Fastify from 'fastify'
import type { FastifyInstance } from 'fastify'
import type { CameraAgentCapability } from '@dreamloom/script-core'
import multipart from '@fastify/multipart'
import websocket from '@fastify/websocket'
import { fileURLToPath } from 'node:url'
import { closeDb, createDb } from './db/index.js'
import type { Db } from './db/index.js'
import { ensureLocalUser } from './identity.js'
import { dramaRoutes } from './routes/drama.js'
import { outlineRoutes } from './routes/outline.js'
import { stageRoutes } from './routes/stage.js'
import { stageLibraryRoutes } from './routes/stageLibrary.js'
import { stagePackRoutes } from './routes/stage-packs.js'
import { adoptDramaStagePacks, StagePackRegistry, type StagePackRegistryOptions } from './stage/packs.js'
import { entityRoutes } from './routes/entities.js'
import { assetRoutes } from './routes/assets.js'
import { cameraExportRoutes } from './routes/camera-exports.js'
import { mediaLibraryRoutes } from './routes/media-library.js'
import { imageGenRoutes } from './routes/imagegen.js'
import { videoGenRoutes } from './routes/videogen.js'
import { generationJobRoutes } from './routes/generationJobs.js'
import { videoGenResourceRoutes } from './routes/videoGenResources.js'
import { agentRoutes } from './routes/agent.js'
import { agentAttachmentRoutes } from './routes/agentAttachments.js'
import { scriptRewriteRoutes } from './routes/scriptRewrite.js'
import { AgentAttachmentService } from './agent/attachments/service.js'
import { DEFAULT_AGENT_ATTACHMENT_LIMITS } from '@dreamloom/agent-runtime/agent/attachments/config'
import type { AgentAttachmentLimits } from './agent/attachments/types.js'
import { OcrManager } from '@dreamloom/agent-runtime/agent/attachments/ocr/manager'
import { ocrConfigFromEnv } from '@dreamloom/agent-runtime/agent/attachments/ocr/config'
import type { OcrConfig } from '@dreamloom/agent-runtime/agent/attachments/ocr/types'
import { eventRoutes } from './routes/events.js'
import { historyRoutes } from './routes/history.js'
import { settingsRoutes } from './routes/settings.js'
import { artStyleRoutes } from './routes/art-styles.js'
import { dataRootSettingsRoutes } from './routes/data-root-settings.js'
import { accountRoutes } from './routes/account.js'
import { createDramaEventBus, createEventBus } from './realtime/event-bus.js'
import type { EventBus, StageSceneChangedEvent } from './realtime/event-bus.js'
import { DEFAULT_PRESIGN_TTL_SECONDS } from './storage/index.js'
import type { ObjectStorage } from './storage/types.js'
import type { LocalDataRoot } from './storage/data-root.js'
import { reconcileStageReferenceCaches } from './stage/blobs.js'
import { loadSettingsKey } from './settings/crypto.js'
import { ProviderSettingsService } from './settings/service.js'
import { recoverStageCloneGroups } from './stage/publishing.js'
import type { ImageGenEnvConfig } from './imagegen/index.js'
import type { VideoGenEnvConfig } from './videogen/index.js'
import type { AgentLlmEnvConfig } from '@dreamloom/agent-runtime'
import type { AgentStepBudgets } from '@dreamloom/agent-runtime'
import { dirname, join } from 'node:path'
import { createHash, timingSafeEqual } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { defaultAgentSkillsDir } from '@dreamloom/agent-runtime/agent/skills'
import type { AgentCreativeSkillPaths, AgentPluginCapabilities } from '@dreamloom/agent-runtime/agent/skills'
import type { PrincipalProvider } from './identity.js'
import type { InjectedAgentRequest } from './agent/tools/api.js'
import { registerTenancyHook } from './tenancy.js'
import { AGENT_DELEGATION_HEADER, createAgentDelegationVerifier } from '@dreamloom/agent-runtime/delegation'
import { createRemoteAgent } from './agent/remote.js'
import type { RemoteAgentOptions } from './agent/remote.js'
import { McpCredentialStore } from './agent/mcp-credentials.js'
import { normalizeMcpOAuthOrigin } from './agent/mcp-oauth.js'
import { registerMcpOAuthRoutes } from './routes/mcp-oauth.js'
import { createBrowserCamera } from './agent/browser-camera.js'
import { interactionPluginRoutes } from './routes/interaction-plugins.js'
import type { InteractionPluginRegistry } from './interaction-plugins/registry.js'

export type BuildServerOptions = {
  dbPath: string
  assetStorage: ObjectStorage
  interactionPluginRegistry?: InteractionPluginRegistry
  stagePackRegistry?: StagePackRegistryOptions
  localDataRoot?: LocalDataRoot
  pickDataDirectory?: (current: string) => Promise<string | null>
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
  /** Per-task Agent model-step budgets; defaults are defined by agent-runtime. */
  agentStepBudgets?: AgentStepBudgets
  /**
   * Multipart upload cap in bytes (default 20 MiB — @fastify/multipart's
   * built-in default is 1 MiB, too small for avatars/set images).
   * Overridable so tests can exercise the oversize path with small buffers.
   */
  maxUploadBytes?: number
  /**
   * Agent session attachment limits (file size, per-message count, per-session
   * quota, inline-text cap). Defaults to {@link DEFAULT_AGENT_ATTACHMENT_LIMITS}.
   */
  agentAttachmentLimits?: AgentAttachmentLimits
  /**
   * 应用版本与形态:桌面宿主注入 `app.getVersion()` 与 `'desktop'`;
   * 独立 server 默认 `0.0.0` / `'web'`。经 `/api/app-info` 供关于页读取。
   */
  appVersion?: string
  appRuntime?: 'desktop' | 'web'
  /**
   * OCR 引擎配置;缺省时由 `process.env` + `<dbPath 所在目录>/ocr` 推导。
   * 宿主(桌面/测试)可注入显式 helper 路径与缓存目录。
   */
  ocrConfig?: OcrConfig
  /** Env used as the fallback layer under DB provider settings. */
  providerEnv?: Record<string, string | undefined>
  /** Explicit 32-byte AES key for provider settings; tests only. */
  providerSettingsKey?: Buffer
  /**
   * Agent Skills 目录(bundling 后 import.meta.url 不可信,由宿主注入)。
   * 默认 {@link defaultAgentSkillsDir()}(基于 import.meta.url,仅未打包场景安全)。
   */
  agentSkillsDir?: URL
  creativeSkills?: AgentCreativeSkillPaths
  loadAgentPlugins?: () => Promise<AgentPluginCapabilities>
  /**
   * 桌面宿主注入的窗口 API 令牌，使用 `x-dreamloom-local-token` 请求头。
   * Agent 回调使用独立的 app-api 签名凭证。未配置时不启用本地守卫。
   */
  localApiToken?: string
  /** Optional desktop host capability exposed through local Agent chat. */
  cameraStudio?: CameraAgentCapability
  browserCamera?: boolean
  /** 身份解析入口；缺省为无登录的本地单用户。SaaS 替换此适配器。 */
  principalProvider?: PrincipalProvider
  remoteAgent?: RemoteAgentOptions
  mcpOAuthOrigin?: string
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
    ocr: OcrManager
    appVersion: string
    appRuntime: 'desktop' | 'web'
    events: EventBus
    stageEvents: EventBus<StageSceneChangedEvent>
    providerSettings: ProviderSettingsService
    agentSkillsDir: URL
    creativeSkills: AgentCreativeSkillPaths | null
  }
}

export const DEFAULT_MAX_UPLOAD_BYTES = 20 * 1024 * 1024

const LOCAL_TOKEN_HEADER = 'x-dreamloom-local-token'
const LOOPBACK_HOST = /^127\.0\.0\.1:\d+$/

/** 常量时间比较令牌:先哈希成等长摘要再 timingSafeEqual,长度不等也安全。 */
function localTokenMatches(provided: string, expected: string): boolean {
  const a = createHash('sha256').update(provided).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}

/**
 * 本地访问守卫:仅当注入 localApiToken 时注册(在所有业务路由之前)。
 * Host 必须指向本机回环——已 listen 时精确匹配绑定的 127.0.0.1:<port>;
 * 未 listen 的 inject 场景 address() 为 null,退化为接受任意 127.0.0.1:<port>。
 */
function registerLocalApiGuard(
  app: FastifyInstance,
  localApiToken: string,
  verifyAgent?: ReturnType<typeof createAgentDelegationVerifier>,
): void {
  const unauthorized = (reply: import('fastify').FastifyReply) =>
    reply.code(401).send({
      error: { code: 'UNAUTHORIZED_LOCAL_ACCESS', message: 'missing or invalid desktop credentials, or non-loopback host' },
    })
  app.addHook('onRequest', async (request, reply) => {
    const host = request.headers.host
    const address = app.server.address()
    const bound = typeof address === 'object' && address !== null ? address.port : null
    const hostOk = typeof host === 'string' && (bound !== null ? host === `127.0.0.1:${bound}` : LOOPBACK_HOST.test(host))
    if (!hostOk) return unauthorized(reply)

    const delegation = request.headers[AGENT_DELEGATION_HEADER]
    if (delegation !== undefined) {
      if (verifyAgent?.(delegation, 'app-api')) return
      return unauthorized(reply)
    }
    const provided = request.headers[LOCAL_TOKEN_HEADER]
    if (typeof provided === 'string' && localTokenMatches(provided, localApiToken)) return
    return unauthorized(reply)
  })
}

export async function buildServer(opts: BuildServerOptions): Promise<FastifyInstance> {
  const mcpOptions = opts.localApiToken ? undefined : opts.remoteAgent
  const cameraStudio = opts.localApiToken ? opts.cameraStudio : undefined
  const browserCamera = opts.browserCamera !== false && opts.appRuntime !== 'desktop' && !opts.localApiToken &&
    (!opts.remoteAgent || opts.remoteAgent.mcpOnly) ? createBrowserCamera() : undefined
  const oauthOrigin = mcpOptions && opts.principalProvider && opts.mcpOAuthOrigin
    ? normalizeMcpOAuthOrigin(opts.mcpOAuthOrigin) : undefined
  const remoteAgent = opts.remoteAgent ? createRemoteAgent(opts.remoteAgent) : undefined
  const verifyAgent = opts.remoteAgent ? createAgentDelegationVerifier(opts.remoteAgent.privateKey) : undefined
  const migrationsFolder =
    opts.migrationsFolder ?? fileURLToPath(new URL('../drizzle', import.meta.url))
  const db = createDb(opts.dbPath, migrationsFolder)
  const mcpCredentials = mcpOptions && opts.principalProvider
    ? new McpCredentialStore(db, mcpOptions.privateKey)
    : undefined
  // 单机形态的隐式身份:所有剧目归属列落固定本地用户。
  await ensureLocalUser(db)
  // Keep the 100 MiB limit for large pasted messages and legacy transcript imports.
  const app = Fastify({ logger: false, bodyLimit: 100 * 1024 * 1024 })
  await app.register(websocket, { options: { maxPayload: 1024 } })
  await app.register(multipart, {
    limits: { fileSize: opts.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES },
  })
  app.decorate('db', db)
  app.decorate('storage', opts.assetStorage)
  app.decorate('presignTtlSeconds', opts.presignTtlSeconds ?? DEFAULT_PRESIGN_TTL_SECONDS)
  app.decorate('imageGen', opts.imageGen ?? { providers: new Map() })
  app.decorate('videoGen', opts.videoGen ?? { providers: new Map() })
  app.decorate('agentLlm', opts.agentLlm ?? { providers: new Map() })
  app.decorate('appVersion', opts.appVersion ?? '0.0.0')
  app.decorate('appRuntime', opts.appRuntime ?? 'web')
  app.decorate('agentAttachments', new AgentAttachmentService({
    db,
    storage: opts.assetStorage,
    presignTtlSeconds: opts.presignTtlSeconds ?? DEFAULT_PRESIGN_TTL_SECONDS,
    limits: opts.agentAttachmentLimits ?? DEFAULT_AGENT_ATTACHMENT_LIMITS,
  }))
  app.decorate('events', createEventBus())
  app.decorate('stageEvents', createDramaEventBus<StageSceneChangedEvent>())
  app.decorate(
    'ocr',
    new OcrManager(opts.ocrConfig ?? ocrConfigFromEnv(process.env, dirname(opts.dbPath))),
  )
  const settingsKey =
    opts.providerSettingsKey ??
    loadSettingsKey(opts.dbPath === ':memory:' ? undefined : join(dirname(opts.dbPath), 'provider-settings.key'))
  const providerSettings = new ProviderSettingsService({
    db,
    env: opts.providerEnv ?? process.env,
    key: settingsKey,
    initial: {
      imageGen: app.imageGen,
      videoGen: app.videoGen,
      agentLlm: app.agentLlm,
    },
  })
  await providerSettings.load()
  providerSettings.applyTo(app)
  app.decorate('providerSettings', providerSettings)
  app.decorate('agentSkillsDir', opts.agentSkillsDir ?? defaultAgentSkillsDir())
  app.decorate('creativeSkills', opts.creativeSkills ?? null)
  app.decorate('principalDelegation', new AsyncLocalStorage<InjectedAgentRequest>())
  if (opts.localApiToken) registerLocalApiGuard(app, opts.localApiToken, verifyAgent)
  // 统一授权 Agent 回调，并为业务路由和 AgentApi inject 挂载租户身份。
  registerTenancyHook(
    app, db, opts.principalProvider, verifyAgent, mcpCredentials, oauthOrigin,
    cameraStudio ? opts.remoteAgent?.isCameraTurnActive : undefined,
  )
  // 宿主关闭(含 Electron main 退出)时同步释放 better-sqlite3 连接。
  app.addHook('onClose', async () => closeDb(db))
  app.get('/api/health', async () => ({ ok: true }))
  app.get('/api/app-info', async () => ({
    version: app.appVersion,
    runtime: app.appRuntime,
    ...(opts.localDataRoot ? { dataRoot: true } : {}),
  }))
  if (oauthOrigin && opts.principalProvider && mcpOptions && mcpCredentials) {
    const { principalProvider } = opts
    const { privateKey } = mcpOptions
    await app.register(async (instance) => {
      registerMcpOAuthRoutes(instance, oauthOrigin, principalProvider, mcpCredentials, privateKey)
    })
  }
  await app.register(dramaRoutes)
  await app.register(outlineRoutes)
  await app.register(stageRoutes, { ...(browserCamera ? { browserCamera } : {}) })
  const stagePackRegistry = new StagePackRegistry(opts.stagePackRegistry ?? {
    repository: process.env.STAGE_ASSET_REGISTRY_REPO ?? 'DivXPro/dreamhorse-stage-assets',
  }, app.storage)
  await app.register(stageLibraryRoutes, { registry: stagePackRegistry })
  await app.register(stagePackRoutes, { registry: stagePackRegistry })
  await app.register(entityRoutes)
  await app.register(assetRoutes, { maxUploadBytes: opts.maxUploadBytes })
  await app.register(interactionPluginRoutes, {
    ...(opts.interactionPluginRegistry && { registry: opts.interactionPluginRegistry }),
  })
  if (opts.localApiToken && cameraStudio) {
    await app.register(cameraExportRoutes, { maxUploadBytes: opts.maxUploadBytes })
  }
  await app.register(mediaLibraryRoutes)
  await app.register(eventRoutes)
  await app.register(historyRoutes)
  await app.register(imageGenRoutes)
  await app.register(videoGenRoutes)
  await app.register(generationJobRoutes)
  await app.register(videoGenResourceRoutes)
  await app.register(agentAttachmentRoutes)
  await app.register((instance, _options, done) => {
    agentRoutes(
      instance,
      opts.remoteAgent?.mcpOnly ? undefined : remoteAgent,
      mcpOptions ? remoteAgent : undefined,
      mcpCredentials,
      cameraStudio,
      browserCamera,
      opts.agentStepBudgets,
      opts.loadAgentPlugins,
    )
    done()
  })
  await app.register(scriptRewriteRoutes)
  await app.register(settingsRoutes)
  await app.register(artStyleRoutes)
  if (opts.localDataRoot) {
    await app.register(dataRootSettingsRoutes, {
      root: opts.localDataRoot,
      pickDirectory: opts.pickDataDirectory,
    })
  }
  await app.register(accountRoutes)
  await recoverStageCloneGroups(db)
  await adoptDramaStagePacks(db, stagePackRegistry)
  await reconcileStageReferenceCaches(db)
  return app
}
