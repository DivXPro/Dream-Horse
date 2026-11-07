import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { App } from 'electron'

export type DesktopPaths = {
  /** sqlite db / local assets 目录(随 DREAMLOOM_USER_DATA_DIR 可覆盖,测试隔离用)。 */
  userDataDir: string
  /** 打包资源目录:含 drizzle/ 与 agent-skills/ 子目录。 */
  resourcesDir: string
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
 * - dev(未打包):数据落在 userData/dev,资源直接复用仓库内 apps/server 与 apps/web/dist。
 * - packaged(Task 6 布局):资源由 process.resourcesPath 提供。
 */
export function resolveDesktopPaths(app: App): DesktopPaths {
  const envUserDataDir = process.env.DREAMLOOM_USER_DATA_DIR
  if (!app.isPackaged) {
    return {
      userDataDir: envUserDataDir ?? join(app.getPath('userData'), 'dev'),
      resourcesDir: join(repoRoot, 'apps', 'server'),
      webDistDir: join(repoRoot, 'apps', 'web', 'dist'),
    }
  }
  return {
    userDataDir: envUserDataDir ?? app.getPath('userData'),
    resourcesDir: join(process.resourcesPath, 'server-resources'),
    webDistDir: join(process.resourcesPath, 'web'),
  }
}
