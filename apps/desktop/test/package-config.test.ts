import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { App } from 'electron'
import { parse } from 'yaml'
import { resolveDesktopPaths } from '../src/paths.js'

// 打包配置契约:electron-builder 资源布局 + esbuild external 白名单。
// 防回归:改 externals / extraResources / asarUnpack 时必须先更新本测试。
const desktopDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(desktopDir, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>
  dependencies: Record<string, string>
  devDependencies: Record<string, string>
}
const buildScript: string = pkg.scripts.build as string
expect(buildScript, 'package.json scripts.build must exist').toBeTypeOf('string')
const builder = parse(
  readFileSync(join(desktopDir, 'electron-builder.yml'), 'utf8'),
) as Record<string, unknown>

describe('electron-builder config', () => {
  it('resolves the bundled Agent skills source for local embedded runs', () => {
    const paths = resolveDesktopPaths({ isPackaged: false, getPath: () => '/tmp/dreamloom' } as unknown as App)
    const resources = builder.extraResources as { from: string; to: string }[]
    const skills = resources.find(({ to }) => to === 'server-resources/agent-skills')
    expect(paths.agentSkillsDir).toBe(join(desktopDir, skills!.from))
    expect(existsSync(join(paths.agentSkillsDir, 'storyboarding', 'SKILL.md'))).toBe(true)
  })

  it('ships web dist, drizzle migrations and agent skills as extraResources', () => {
    const extraResources = builder.extraResources as { from: string; to: string }[]
    expect(extraResources).toEqual(
      expect.arrayContaining([
        { from: '../web/dist', to: 'web' },
        { from: '../server/drizzle', to: 'server-resources/drizzle' },
        { from: '../../packages/agent-runtime/agent-skills', to: 'server-resources/agent-skills' },
      ]),
    )
    // electron-builder 对不存在的 source 只告警不打断:仓库内资源(常量在库)
    // 必须存在;web/dist 是构建产物,由 package 脚本先行构建,这里不断言。
    for (const { from } of extraResources) {
      if (from.includes('dist')) continue
      expect(existsSync(join(desktopDir, from)), `extraResources source missing: ${from}`).toBe(
        true,
      )
    }
  })

  it('unpacks native modules and pdfjs/loro wasm assets from the asar', () => {
    const asarUnpack = builder.asarUnpack as string[]
    for (const pattern of [
      // 主入口必须在 asar 外:require-ESM(pdfjs .mjs)按 parent URL 解析,
      // asar 虚拟路径会让 Electron ESM loader 永久阻塞。
      'dist/main.cjs',
      'dist/camera-preload.cjs',
      '**/*.node',
      '**/pdfjs-dist/**',
      '**/loro-crdt/**',
      '**/standard_fonts/**',
      '**/wasm/**',
      'native/**',
    ]) {
      expect(asarUnpack).toContain(pattern)
    }
  })

  it('packages the main bundle, manifest, native shadow copy and prod node_modules', () => {
    const files = builder.files as string[]
    for (const entry of ['dist/main.cjs', 'dist/camera-preload.cjs', 'package.json', 'native/**', 'node_modules/**']) {
      expect(files).toContain(entry)
    }
  })

  it('declares app metadata, artifact naming and release output dir', () => {
    expect(builder.appId).toBe('com.dreamloom.app')
    expect(builder.productName).toBe('DreamHorse')
    expect(builder.artifactName).toContain('${os}-${arch}')
    expect(builder.directories).toEqual({ output: 'release' })
    expect(builder.npmRebuild).toBe(false)
    expect(builder.nodeGypRebuild).toBe(false)
  })

  it('leaves macOS architecture selection to the CLI', () => {
    const mac = builder.mac as {
      category: string
      target: string[]
    }
    expect(mac.category).toBe('public.app-category.productivity')
    // target 不预置双 arch:否则 electron-builder 即使收到 --arm64 也会继续
    // 构建 x64,并把当前 host 的 SQLite 绑定错误地带进另一 arch 的包。
    expect(mac.target).toEqual(['dmg', 'zip'])

    const win = builder.win as { target: { target: string; arch: string[] }[] }
    expect(win.target).toEqual([{ target: 'nsis', arch: ['x64'] }])
  })
})

describe('esbuild main bundle externals', () => {
  it('keeps electron and native/wasm packages external', () => {
    for (const mod of [
      'electron',
      'better-sqlite3',
      '@napi-rs/canvas',
      'pdfjs-dist',
      'loro-crdt',
    ]) {
      expect(buildScript).toContain(`--external:${mod}`)
    }
  })

  it('rewrites dynamic import() to require for the CJS bundle', () => {
    // Electron 的 ESM loader 无法解析 asar 内的 parentURL:CJS bundle 里任何
    // 惰性 import()(如 AWS SDK 凭据链的 import("node:http"))在打包后启动即挂死。
    expect(buildScript).toContain('--supported:dynamic-import=false')
    expect(buildScript).toContain('--format=cjs')
  })
})

describe('dependency hygiene', () => {
  it('does not depend on tsx or vite dev servers', () => {
    for (const key of Object.keys(pkg.dependencies)) {
      expect(['tsx', 'vite']).not.toContain(key)
    }
    for (const key of Object.keys(pkg.devDependencies)) {
      expect(['tsx', 'vite']).not.toContain(key)
    }
  })

  it('declares napi-rs canvas platform binaries as direct dependencies', () => {
    // electron-builder 不收集 optionalDependencies:@napi-rs/canvas 的平台二进制
    // 必须显式声明,否则运行期探测落到 wasi fallback(require-ESM 在主进程挂死)。
    for (const platformPkg of [
      '@napi-rs/canvas-darwin-arm64',
      '@napi-rs/canvas-darwin-x64',
      '@napi-rs/canvas-win32-x64-msvc',
    ]) {
      expect(pkg.dependencies[platformPkg]).toBeDefined()
    }
  })
})
