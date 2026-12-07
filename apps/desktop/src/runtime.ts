import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { CameraAgentCapability } from '@dreamloom/script-core'
import { createServerRuntime } from '@dreamloom/server/runtime'
import fastifyStatic from '@fastify/static'
import { createDesktopAgentProcess, type ForkDesktopAgent } from './agent-process.js'
import { readDesktopAgentPlugins } from './agent-plugin-capabilities.js'
import { syncCreativeSkills } from './creative-skills.js'
import type { AgentCreativeSkillPaths } from '@dreamloom/agent-runtime/agent/skills'

// Electron 的 ABI 与仓库内 Node 不同:better-sqlite3 需要独立的预编译副本
// (scripts/ensure-electron-native.mjs 产物,落在 <pkg>/native/)。
// 仅在 Electron 宿主下注入(process.versions.electron 判别;vitest/node 下为 null);
// 本文件在 vitest 下是 <pkg>/src,bundle 里内联进 <pkg>/dist——深度一致。
const electronNativeBinding =
  process.versions.electron != null && typeof __dirname !== 'undefined'
    ? join(__dirname, '..', 'native', 'better_sqlite3.node')
    : null

// 打包后 native/** 在 asarUnpack 之下,真实文件位于 app.asar.unpacked。
// better-sqlite3 对该路径做 require + dlopen,直接给 asar 内的虚拟路径不可靠,
// 存在 unpacked 副本时优先使用。
function resolveNativeBinding(): string | null {
  if (!electronNativeBinding) return null
  const unpacked = electronNativeBinding.replace(/app\.asar(?=$|\/)/, 'app.asar.unpacked')
  if (unpacked !== electronNativeBinding && existsSync(unpacked)) return unpacked
  return electronNativeBinding
}

// 模块目录:vitest 下是 <pkg>/src,bundle 里内联进 <pkg>/dist——都只需上跳一级即包根。
const packageDir =
  typeof __dirname === 'undefined'
    ? join(dirname(fileURLToPath(import.meta.url)), '..')
    : join(__dirname, '..')

const agentProcessEnvKeys = new Set([
  'PATH', 'PATHEXT', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PROGRAMDATA', 'PSMODULEPATH',
  'PROGRAMFILES', 'PROGRAMFILES(X86)', 'COMMONPROGRAMFILES', 'COMMONPROGRAMFILES(X86)',
  'HOMEDRIVE', 'HOMEPATH', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LANGUAGE',
  'LD_LIBRARY_PATH', 'DYLD_LIBRARY_PATH', 'DYLD_FALLBACK_LIBRARY_PATH', 'TESSDATA_PREFIX',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_USE_ENV_PROXY',
  'NODE_EXTRA_CA_CERTS', 'NODE_USE_SYSTEM_CA', 'SSL_CERT_DIR', 'SSL_CERT_FILE',
])

/**
 * 解析随包分发的原生 OCR helper(<pkg>/native/<name>)。
 * 打包后 native/** 在 asarUnpack 之下,真实文件位于 app.asar.unpacked;
 * 与 resolveNativeBinding 同一套 asar 改写:存在 unpacked 副本时优先使用。
 */
export function resolveNativeAsset(
  name: string,
  pkgDir: string = packageDir,
): string | null {
  const candidate = join(pkgDir, 'native', name)
  // 先看 unpacked:asar 虚拟路径即使 existsSync 为真,child_process 也无法执行。
  const unpacked = candidate.replace(/app\.asar(?=$|[\\/])/, 'app.asar.unpacked')
  if (unpacked !== candidate && existsSync(unpacked)) return unpacked
  if (existsSync(candidate)) return candidate
  return null
}

/**
 * 桌面宿主的 OCR 环境变量:Windows 开启按需下载,
 * macOS 仅使用随包 Vision,不下载 tesseract;
 * 原生 helper 仅在对应平台且文件确实存在时注入(缺文件不能给 server 一个假路径)。
 * 平台判断留在这个桌面适配层,server 只按 env 读取。
 */
export function desktopOcrEnv(
  pkgDir: string,
  platform: NodeJS.Platform,
): Record<string, string> {
  const env: Record<string, string> = {
    OCR_AUTO_INSTALL: platform === 'darwin' ? '0' : '1',
  }
  if (platform === 'darwin') {
    const visionCmd = resolveNativeAsset('vision-ocr', pkgDir)
    if (visionCmd) env['OCR_VISION_CMD'] = visionCmd
  }
  if (platform === 'win32') {
    const windowsScript = resolveNativeAsset('windows-ocr.ps1', pkgDir)
    if (windowsScript) env['OCR_WINDOWS_SCRIPT'] = windowsScript
  }
  return env
}

/**
 * 桌面宿主(Electron main,Task 5)内嵌的应用 runtime:
 * 启动 server、把 web 构建产物托管在同一 origin、并强制本地令牌。
 * 本模块是纯 Node(不触碰 Electron API),可在 vitest 下直接单测。
 */
export type StartDesktopRuntimeOptions = {
  /** 数据目录:sqlite db 与 local assets 落在其下(自动创建)。 */
  userDataDir: string
  /** 资源目录，包含 drizzle/ 子目录。 */
  resourcesDir: string
  agentSkillsDir?: string
  agentPluginsDir?: string
  agentPluginCatalogUrl?: string
  creativeSkillTemplatesDir?: string
  editableCreativeSkillsDir?: string
  forkAgent?: ForkDesktopAgent
  cameraStudio?: CameraAgentCapability
  pickDataDirectory?: (current: string) => Promise<string | null>
  /** web 构建产物目录:包含 index.html。 */
  webDistDir: string
  /** 额外环境变量(覆盖 process.env;如存储/Provider 配置)。 */
  env?: Record<string, string | undefined>
}

export type DesktopRuntime = {
  /** http://127.0.0.1:<port>(port 由 OS 分配,保证不撞 8787)。 */
  origin: string
  /** base64url,32 随机字节;Electron 窗口加载 origin 时注入请求头。 */
  token: string
  /** Local Agent plugin install root, when the desktop host manages plugins. */
  agentPluginsDir?: string
  agentPluginCatalogUrl?: string
  /** 幂等:重复调用安全。 */
  close(): Promise<void>
}

export async function startDesktopRuntime(
  opts: StartDesktopRuntimeOptions,
): Promise<DesktopRuntime> {
  const userDataDir = opts.userDataDir
  await mkdir(userDataDir, { recursive: true })

  // 桌面宿主(Electron)下注入 Electron ABI 的绑定路径;显式 env 优先。
  const nativeBinding = resolveNativeBinding()
  if (nativeBinding && existsSync(nativeBinding)) {
    process.env.BETTER_SQLITE3_BINDING ??= nativeBinding
  }

  const token = randomBytes(32).toString('base64url')
  const env: Record<string, string | undefined> = {
    ...process.env,
    ...desktopOcrEnv(packageDir, process.platform),
    MAGPIE_ENABLED: '1',
    ...opts.env,
    ASSET_STORAGE: 'local',
    ASSET_DIR: join(userDataDir, 'assets'),
    ASSET_DIR_CONFIGURABLE: '1',
  }
  const agentSkillsDir = pathToFileURL((opts.agentSkillsDir ?? join(opts.resourcesDir, 'agent-skills')) + '/')
  const { creativeSkillTemplatesDir, editableCreativeSkillsDir } = opts
  let creativeSkills: AgentCreativeSkillPaths | undefined
  if (creativeSkillTemplatesDir) {
    creativeSkills = { bundledDir: pathToFileURL(creativeSkillTemplatesDir + '/') }
    if (editableCreativeSkillsDir) {
      try {
        await syncCreativeSkills(creativeSkillTemplatesDir, editableCreativeSkillsDir)
        creativeSkills.editableDir = pathToFileURL(editableCreativeSkillsDir + '/')
      } catch (error) {
        console.warn('[desktop] Unable to initialize editable creative skills:', error)
      }
    }
  }
  const { forkAgent, agentPluginsDir } = opts
  const agentPluginCatalogUrl = opts.agentPluginCatalogUrl ?? env['DREAMLOOM_AGENT_PLUGIN_CATALOG_URL']
  const agent = forkAgent ? createDesktopAgentProcess(() => {
    const childEnv = Object.fromEntries(
      Object.entries(env).filter((entry): entry is [string, string] => {
        const key = entry[0].toUpperCase()
        return entry[1] !== undefined && (
          agentProcessEnvKeys.has(key) || /^(OCR_|TESSERACT_|AGENT_ATTACHMENT_|AGENT_STEP_BUDGET_|LC_)/.test(key)
        )
      }),
    )
    return forkAgent(childEnv)
  }) : undefined

  const runtime = await createServerRuntime({
    dataDir: userDataDir,
    env,
    migrationsFolder: join(opts.resourcesDir, 'drizzle'),
    agentSkillsDir,
    ...(creativeSkills ? { creativeSkills } : {}),
    ...(agentPluginsDir ? {
      loadAgentPlugins: () => readDesktopAgentPlugins(agentPluginsDir, creativeSkills?.editableDir),
    } : {}),
    localApiToken: token,
    ...(agent ? { remoteAgent: agent.remoteAgent } : {}),
    ...(opts.pickDataDirectory ? { pickDataDirectory: opts.pickDataDirectory } : {}),
    ...(opts.cameraStudio ? { cameraStudio: opts.cameraStudio } : {}),
    enableJobSweep: true,
    jobSweepIntervalMs: 2_000,
    // 桌面启动即预热 OCR 原生资产:首次导入附件时无需等待下载。
    enableOcrPrefetch: !agent,
  })

  try {
    // API 路由已在 createServerRuntime 内注册;静态托管后注册,
    // /api/* 优先匹配,不会落入 index.html。
    await runtime.app.register(fastifyStatic, { root: opts.webDistDir })
    await runtime.app.listen({ host: '127.0.0.1', port: 0 })
  } catch (err) {
    // 监听/静态托管失败:尽力释放 runtime(sweep + sqlite)再原样上抛。
    await runtime.close().catch(() => {})
    throw err
  }

  const address = runtime.app.server.address()
  if (typeof address !== 'object' || address === null || typeof address.port !== 'number') {
    await runtime.close().catch(() => {})
    throw new Error(`unexpected server address: ${JSON.stringify(address)}`)
  }
  const origin = `http://127.0.0.1:${address.port}`
  agent?.start({
    systemOrigin: origin,
    dataDir: runtime.dataDir,
    skillsDir: agentSkillsDir.href,
    ...(agentPluginsDir ? { agentPluginsDir } : {}),
    ...(creativeSkills ? {
      creativeSkills: {
        bundledDir: creativeSkills.bundledDir.href,
        ...(creativeSkills.editableDir ? { editableDir: creativeSkills.editableDir.href } : {}),
      },
    } : {}),
  })

  let closing: Promise<void> | undefined
  return {
    origin,
    token,
    ...(agentPluginsDir ? { agentPluginsDir } : {}),
    ...(agentPluginCatalogUrl ? { agentPluginCatalogUrl } : {}),
    close() {
      return closing ??= (async () => {
        try {
          await agent?.close()
        } finally {
          await runtime.close()
        }
      })()
    },
  }
}
