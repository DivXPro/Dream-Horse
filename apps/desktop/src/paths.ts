import { existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { App } from 'electron'

export type DesktopPaths = {
  /** sqlite db / local assets 目录(随 DREAMLOOM_USER_DATA_DIR 可覆盖,测试隔离用)。 */
  userDataDir: string
  /** 资源目录，包含 drizzle/ 子目录。 */
  resourcesDir: string
  /** Agent 的内置 Skill 目录。 */
  agentSkillsDir: string
  /** 已安装 Agent 插件、Skill 和运行时的本地目录。 */
  agentPluginsDir: string
  creativeSkillTemplatesDir?: string
  editableCreativeSkillsDir?: string
  /** web 构建产物目录:含 index.html。 */
  webDistDir: string
}

// 本文件位于 <pkg>/src(dev/vitest,ESM)或 <pkg>/dist(esbuild CJS 打包产物)——
// 两者都是 apps/desktop 下一层,因此向上三级即仓库根。
// CJS bundle 里没有 import.meta.url,退而用 __dirname(两者深度一致)。
const pkgDir =
  typeof __dirname === 'undefined'
    ? dirname(fileURLToPath(import.meta.url))
    : __dirname
const repoRoot = join(pkgDir, '..', '..', '..')

/** Resolve the profile before Electron opens Chromium storage or takes the singleton lock. */
export function configureDesktopIdentity(app: App): void {
  const name = app.isPackaged ? 'DreamHorse' : 'DreamHorse Dev'
  const parent = app.getPath('appData')
  const legacy = app.isPackaged ? ['DreamLoom', '@dreamloom/desktop'] : ['DreamLoom Dev']
  const candidates = [name, ...legacy].map((folder) => join(parent, folder))
  const explicit = app.commandLine.getSwitchValue('user-data-dir')
  const profile = explicit || candidates.find((dir) => existsSync(join(dir, 'data-root.json')))
    || candidates.find((dir) => existsSync(join(dir, 'app.db')))
    || candidates.find((dir) => existsSync(dir)) || join(parent, name)
  mkdirSync(profile, { recursive: true })
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.setName(name)
}

/**
 * 桌面数据/资源路径解析。
 * - dev: 使用启动时选定的独立 profile，复用仓库内的迁移、Skills 和 Web 构建。
 * - packaged: 资源由 process.resourcesPath 提供。
 */
export function resolveDesktopPaths(app: App): DesktopPaths {
  const envUserDataDir = process.env.DREAMLOOM_USER_DATA_DIR
  if (!app.isPackaged) {
    return {
      userDataDir: envUserDataDir ?? app.getPath('userData'),
      resourcesDir: join(repoRoot, 'apps', 'server'),
      agentSkillsDir: join(repoRoot, 'packages', 'agent-runtime', 'agent-skills'),
      agentPluginsDir: join(envUserDataDir ?? app.getPath('userData'), 'agent-plugins'),
      webDistDir: join(repoRoot, 'apps', 'web', 'dist'),
    }
  }
  return {
    userDataDir: envUserDataDir ?? app.getPath('userData'),
    resourcesDir: join(process.resourcesPath, 'server-resources'),
    agentSkillsDir: join(process.resourcesPath, 'agent', 'skills'),
    agentPluginsDir: join(envUserDataDir ?? app.getPath('userData'), 'agent-plugins'),
    creativeSkillTemplatesDir: join(process.resourcesPath, 'agent', 'creative-skill-templates'),
    editableCreativeSkillsDir: join(app.getPath('home'), '.horse', 'skills'),
    webDistDir: join(process.resourcesPath, 'web'),
  }
}
