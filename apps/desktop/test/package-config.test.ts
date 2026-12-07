import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createPackage } from '@electron/asar'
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
    const system = resources.find(({ to }) => to === 'agent/skills/system')
    const creative = resources.find(({ to }) => to === 'agent/creative-skill-templates')
    expect(join(paths.agentSkillsDir, 'system')).toBe(join(desktopDir, system!.from))
    expect(join(paths.agentSkillsDir, 'creative')).toBe(join(desktopDir, creative!.from))
    expect(existsSync(join(paths.agentSkillsDir, 'system/storyboarding/SKILL.md'))).toBe(true)
    expect(existsSync(join(paths.agentSkillsDir, 'creative/storyboard-craft/references/lighting.md'))).toBe(true)
  })

  it('ships web dist, drizzle migrations and agent skills as extraResources', () => {
    const extraResources = builder.extraResources as { from: string; to: string }[]
    expect(extraResources).toEqual(
      expect.arrayContaining([
        { from: '../web/dist', to: 'web' },
        { from: '../server/drizzle', to: 'server-resources/drizzle' },
        { from: '../../packages/agent-runtime/agent-skills/system', to: 'agent/skills/system' },
        { from: '../../packages/agent-runtime/agent-skills/creative', to: 'agent/creative-skill-templates' },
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

  it('ships the Windows tray icon as a loose resource', () => {
    const win = builder.win as { extraResources: { from: string; to: string }[] }
    expect(win.extraResources).toContainEqual({ from: 'build/icon.ico', to: 'tray-icon.ico' })
    expect(existsSync(join(desktopDir, 'build', 'icon.ico'))).toBe(true)
  })

  it('unpacks native modules and pdfjs/loro wasm assets from the asar', () => {
    const asarUnpack = builder.asarUnpack as string[]
    for (const pattern of [
      // 主入口必须在 asar 外:require-ESM(pdfjs .mjs)按 parent URL 解析,
      // asar 虚拟路径会让 Electron ESM loader 永久阻塞。
      'dist/main.cjs',
      'dist/agent-worker.cjs',
      'dist/camera-preload.cjs',
      'dist/forma-worker.cjs',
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
    for (const entry of ['dist/main.cjs', 'dist/agent-worker.cjs', 'dist/camera-preload.cjs', 'dist/forma-worker.cjs', 'package.json', 'native/**', 'node_modules/**']) {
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

describe('packaged content audit', () => {
  async function auditPackage(location: 'asar' | 'loose', path: string) {
    const hook = builder.afterPack
    expect(hook).toBeTypeOf('string')
    const { default: afterPack } = await import(pathToFileURL(join(desktopDir, hook as string)).href)
    const scratch = await mkdtemp(join(tmpdir(), 'desktop-package-audit-'))
    try {
      const source = join(scratch, 'asar-source')
      const appOutDir = join(scratch, 'app-out')
      const resources = join(appOutDir, 'resources')
      const fixture = join(location === 'asar' ? source : resources, path)
      await mkdir(dirname(fixture), { recursive: true })
      await mkdir(source, { recursive: true })
      await mkdir(resources, { recursive: true })
      await writeFile(join(source, 'package.json'), '{}')
      await writeFile(fixture, 'test fixture')
      await createPackage(source, join(resources, 'app.asar'))
      await afterPack({ appOutDir, packager: { getResourcesDir: () => resources } })
    } finally {
      await rm(scratch, { recursive: true, force: true })
    }
  }

  it.each([
    ['asar', 'node_modules/@dreamloom/server/data/assets/local.png'],
    ['asar', 'node_modules/another-package/.env'],
    ['asar', 'native/app.db'],
    ['loose', 'app.asar.unpacked/native/app.db-wal'],
    ['loose', 'server-resources/assets/local.png'],
    ['loose', 'web/.env.production.local'],
    ['asar', 'node_modules/forma-3d/lib/edge.mjs'],
    ['loose', 'web/assets/forma-aBcd1234.wasm'],
    ['loose', 'web/assets/formaModel.worker-aBcd1234.js'],
    ['loose', 'forma/forma-3d-0.4.5.tgz'],
  ] as const)('stops packaging when %s contains %s', async (location, path) => {
    await expect(auditPackage(location, path)).rejects.toThrow(/Unexpected file in desktop package/)
  })

  it('keeps the shipped web media and migration resources', async () => {
    await expect(auditPackage('loose', 'web/assets/logo.png')).resolves.toBeUndefined()
    await expect(auditPackage('loose', 'server-resources/drizzle/0001_schema.sql')).resolves.toBeUndefined()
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
  it('keeps workspace source packages out of the packaged dependency tree', () => {
    expect(Object.keys(pkg.dependencies).filter((name) => name.startsWith('@dreamloom/'))).toEqual([])
  })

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
