import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { App } from 'electron'

export type DesktopPaths = {
  /** sqlite db / local assets 目录(随 DREAMLOOM_USER_DATA_DIR 可覆盖,测试隔离用)。 */
  userDataDir: string
  /** 资源目录，包含 drizzle/ 子目录。 */
  resourcesDir: string
  agentSkillsDir: string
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

/**
 * 桌面数据/资源路径解析。
 * - dev(未打包):数据目录直接用 getPath('userData')——main.ts 在非打包时已把
 *   应用名设为 'DreamLoom Dev',因此落在独立的 DreamLoom Dev 应用文件夹,
 *   与正式发布应用的 DreamLoom 文件夹并列隔离;资源复用仓库内的迁移、Skills 和 Web 构建。
 * - packaged(Task 6 布局):资源由 process.resourcesPath 提供。
 */
export function resolveDesktopPaths(app: App): DesktopPaths {
  const envUserDataDir = process.env.DREAMLOOM_USER_DATA_DIR
  if (!app.isPackaged) {
    return {
      userDataDir: envUserDataDir ?? app.getPath('userData'),
      resourcesDir: join(repoRoot, 'apps', 'server'),
      agentSkillsDir: join(repoRoot, 'packages', 'agent-runtime', 'agent-skills'),
      webDistDir: join(repoRoot, 'apps', 'web', 'dist'),
    }
  }
  const resourcesDir = join(process.resourcesPath, 'server-resources')
  return {
    userDataDir: envUserDataDir ?? app.getPath('userData'),
    resourcesDir,
    agentSkillsDir: join(resourcesDir, 'agent-skills'),
    webDistDir: join(process.resourcesPath, 'web'),
  }
}
