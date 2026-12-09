import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { CameraAgentCapability } from '@dreamloom/script-core'
import { buildServer } from './server.js'
import type { PrincipalProvider } from './identity.js'
import { createObjectStorageFromEnv } from './storage/index.js'
import { openLocalDataRoot, type LocalDataRoot } from './storage/data-root.js'
import { createImageGenProvidersFromEnv } from './imagegen/index.js'
import { createVideoGenProvidersFromEnv } from './videogen/index.js'
import { agentStepBudgetsFromEnv, createAgentLlmProvidersFromEnv } from '@dreamloom/agent-runtime'
import { agentAttachmentLimitsFromEnv } from '@dreamloom/agent-runtime/agent/attachments/config'
import type { RemoteAgentOptions } from './agent/remote.js'
import { ocrConfigFromEnv } from '@dreamloom/agent-runtime/agent/attachments/ocr/config'
import { ImageGenService } from './imagegen/service.js'
import { VideoGenService } from './videogen/service.js'
import { VideoGenResourceService } from './videogen/resources.js'
import { createGenJobSweep } from './genjobs.js'
import { githubRepositoryFromEnv } from './interaction-plugins/github.js'
import { InteractionPluginRegistry } from './interaction-plugins/registry.js'
import type { AgentCreativeSkillPaths, AgentPluginCapabilities } from '@dreamloom/agent-runtime/agent/skills'

/**
 * 可复用的应用装配:CLI 入口(src/index.ts)与桌面宿主(Electron main,
 * Task 4)共用同一份「目录 → Storage → Provider → buildServer」流水线。
 * 本模块只负责装配,绝不 listen——由调用方决定监听参数与生命周期。
 */
export type CreateServerRuntimeOptions = {
  /** 数据目录:sqlite db 与 local assets 都落在其下(自动创建)。 */
  dataDir: string
  /** 环境变量来源(存储/Provider/附件限制工厂);默认 process.env。 */
  env?: Record<string, string | undefined>
  interactionPluginFetch?: typeof fetch
  migrationsFolder?: string
  agentSkillsDir?: URL
  creativeSkills?: AgentCreativeSkillPaths
  loadAgentPlugins?: () => Promise<AgentPluginCapabilities>
  localApiToken?: string
  pickDataDirectory?: (current: string) => Promise<string | null>
  /** Camera Studio capability supplied by the trusted desktop host. */
  cameraStudio?: CameraAgentCapability
  browserCamera?: boolean
  /** 由宿主注入的可信身份解析器；缺省为本地固定用户。 */
  principalProvider?: PrincipalProvider
  remoteAgent?: RemoteAgentOptions
  /**
   * 后台任务推进:定时驱动 advanceRunningJobs,兜住「无人读取的任务」。
   * 默认启用;测试或显式不需要后台推进时传 false。
   */
  enableJobSweep?: boolean
  /** sweep 轮询间隔;默认 2000,测试可缩短。 */
  jobSweepIntervalMs?: number
  /**
   * 启动时预热 OCR 原生资产下载(桌面宿主开启);
   * 单机 CLI 保持惰性,避免无网络启动变慢。
   */
  enableOcrPrefetch?: boolean
}

export type ServerRuntime = {
  app: FastifyInstance
  dataDir: string
  /** 幂等:停止 sweep 并关闭 app(onClose 释放 sqlite);重复调用安全。 */
  close(): Promise<void>
}

/**
 * The CLI enables local integrations by default. Directory editing requires a
 * loopback bind. Other binds continue using the selected data root.
 */
export function localCliEnv(
  env: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const magpie = env['MAGPIE_ENABLED']?.trim()
  const loopback = /^(?:127\.0\.0\.1|localhost|::1)$/.test(env['HOST'] ?? '127.0.0.1')
  return {
    ...env,
    MAGPIE_ENABLED: magpie ? magpie : '1',
    ASSET_DIR_CONFIGURABLE: loopback ? env['ASSET_DIR_CONFIGURABLE'] ?? '1' : '0',
  }
}

export async function createServerRuntime(
  opts: CreateServerRuntimeOptions,
): Promise<ServerRuntime> {
  const env = opts.env ?? process.env
  const localDirectorySettings = env['ASSET_DIR_CONFIGURABLE']
  const mcpOAuthOrigin = env['MCP_OAUTH_ORIGIN']?.trim()
  const pluginRepository = githubRepositoryFromEnv(env)
  const base = resolve(opts.dataDir)
  mkdirSync(base, { recursive: true })

  let app: FastifyInstance | undefined
  let localDataRoot: LocalDataRoot | undefined
  let dataDir = base
  try {
    if (!opts.principalProvider && (env['ASSET_STORAGE'] ?? 'local') === 'local' &&
      (localDirectorySettings === '1' || localDirectorySettings === '0')) {
      const legacyAssets = env['ASSET_DIR']
      localDataRoot = await openLocalDataRoot(base, legacyAssets ? resolve(legacyAssets) : undefined)
      dataDir = localDataRoot.directory
    }
    const { storage, presignTtlSeconds } = createObjectStorageFromEnv({
      env,
      defaultLocalDir: join(dataDir, 'assets'),
    })
    app = await buildServer({
      dbPath: join(dataDir, 'app.db'),
      assetStorage: localDataRoot?.storage ?? storage,
      ...(pluginRepository && {
        interactionPluginRegistry: new InteractionPluginRegistry(dataDir, pluginRepository, opts.interactionPluginFetch),
      }),
      ...(localDataRoot && localDirectorySettings === '1' ? { localDataRoot } : {}),
      ...(opts.localApiToken && opts.pickDataDirectory ? { pickDataDirectory: opts.pickDataDirectory } : {}),
      presignTtlSeconds,
      imageGen: createImageGenProvidersFromEnv(env),
      videoGen: createVideoGenProvidersFromEnv(env),
      agentLlm: createAgentLlmProvidersFromEnv(env),
      agentStepBudgets: agentStepBudgetsFromEnv(env),
      providerEnv: env,
      agentAttachmentLimits: agentAttachmentLimitsFromEnv(env),
      // 版本/形态由宿主注入(桌面 = app.getVersion()),不读包内 package.json:
      // 打包后 server 源码在 asar 里,没有可靠的 package.json 路径。
      ...(env['APP_VERSION']?.trim() ? { appVersion: env['APP_VERSION'].trim() } : {}),
      appRuntime: env['APP_RUNTIME'] === 'desktop' ? 'desktop' : 'web',
      ocrConfig: ocrConfigFromEnv(env, dataDir),
      ...(opts.migrationsFolder ? { migrationsFolder: opts.migrationsFolder } : {}),
      ...(opts.agentSkillsDir ? { agentSkillsDir: opts.agentSkillsDir } : {}),
      ...(opts.creativeSkills ? { creativeSkills: opts.creativeSkills } : {}),
      ...(opts.loadAgentPlugins ? { loadAgentPlugins: opts.loadAgentPlugins } : {}),
      ...(opts.localApiToken ? { localApiToken: opts.localApiToken } : {}),
      ...(opts.cameraStudio ? { cameraStudio: opts.cameraStudio } : {}),
      ...(opts.browserCamera !== undefined ? { browserCamera: opts.browserCamera } : {}),
      ...(opts.principalProvider ? { principalProvider: opts.principalProvider } : {}),
      ...(opts.remoteAgent ? { remoteAgent: opts.remoteAgent } : {}),
      ...(mcpOAuthOrigin ? { mcpOAuthOrigin } : {}),
    })
  } catch (err) {
    // 装配失败:尽力释放已建资源(如 buildServer 中途抛错时其 onClose
    // 会关 sqlite),再原样上抛。
    if (app) await app.close().catch(() => {})
    localDataRoot?.close()
    throw err
  }

  if (opts.enableOcrPrefetch) app.ocr.prefetch()

  // 推进器每轮现读 app.imageGen/app.videoGen 新建 Service——与路由层
  // 「每请求新建 Service」同理:设置页热更新 Provider 后下一轮立即生效,
  // 不得捕获启动时的配置快照。
  const sweep = createGenJobSweep(
    [
      {
        advanceRunningJobs: () =>
          new ImageGenService({
            db: app.db,
            storage: app.storage,
            config: app.imageGen,
            events: app.events,
          }).advanceRunningJobs(),
      },
      {
        advanceRunningJobs: () =>
          new VideoGenResourceService({
            db: app.db,
            storage: app.storage,
            config: app.videoGen,
          }).advancePendingResources(),
      },
      {
        advanceRunningJobs: () =>
          new VideoGenService({
            db: app.db,
            storage: app.storage,
            config: app.videoGen,
          }).advanceRunningJobs(),
      },
    ],
    { intervalMs: opts.jobSweepIntervalMs ?? 2_000 },
  )
  if (opts.enableJobSweep !== false) sweep.start()

  let closed = false
  return {
    app,
    dataDir,
    async close() {
      if (closed) return
      closed = true
      sweep.stop()
      try {
        await app.close()
      } finally {
        localDataRoot?.close()
      }
    },
  }
}

/**
 * CLI 入口的监听参数:HOST/PORT 可覆盖,默认 127.0.0.1:8787。
 * 非法 PORT(非整数、<0、>65535)抛错;PORT=0 允许(随机端口)。
 */
export function listenOptionsFromEnv(
  env: Record<string, string | undefined>,
): { host: string; port: number } {
  const host = env['HOST'] ?? '127.0.0.1'
  const raw = env['PORT']
  if (raw === undefined || raw === '') return { host, port: 8787 }
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`invalid PORT: ${JSON.stringify(raw)} (expected integer 0..65535)`)
  }
  return { host, port }
}
