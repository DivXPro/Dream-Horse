#!/usr/bin/env node
// 一条命令完成本地桌面包：依赖 → Web/main → Electron native → electron-builder → 校验/SHA-256。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  isMachOBinaryForArch,
  isWindowsX64Binary,
  listReleaseIntermediates,
  resolveBuildPlan,
} from './local-build-plan.mjs'
import { parseLocalVersion, stampPackageVersion } from './set-release-version.mjs'

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = join(desktopDir, '../..')
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'

function readOption(name) {
  const prefix = `${name}=`
  const arg = process.argv.slice(2).find((value) => value.startsWith(prefix))
  return arg === undefined ? undefined : arg.slice(prefix.length)
}

const unsupported = process.argv.slice(2).find(
  (arg) =>
    !arg.startsWith('--target=') &&
    !arg.startsWith('--arch=') &&
    !arg.startsWith('--version='),
)
if (unsupported) throw new Error(`Unknown argument: ${unsupported}`)

const plan = resolveBuildPlan({
  hostPlatform: process.platform,
  hostArch: process.arch,
  target: readOption('--target'),
  arch: readOption('--arch'),
})

function run(command, args) {
  console.log(`\n[local-build] ${command} ${args.join(' ')}`)
  execFileSync(command, args, {
    cwd: rootDir,
    stdio: 'inherit',
    env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
  })
}

function requireFile(path) {
  if (!existsSync(path)) throw new Error(`Expected packaged file is missing: ${path}`)
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

const versionOption = readOption('--version')
const stampedVersion = versionOption === undefined ? null : parseLocalVersion(versionOption)
const desktopPackagePath = join(desktopDir, 'package.json')
if (stampedVersion !== null) {
  // 临时写入版本;退出时(含异常)恢复仓库里的原文件,避免本地构建弄脏工作区。
  const original = readFileSync(desktopPackagePath)
  process.on('exit', () => writeFileSync(desktopPackagePath, original))
}

console.log(`[local-build] target ${plan.platform}/${plan.arch}; native ${plan.nativeMode}`)
run(pnpm, ['install', '--frozen-lockfile', '--ignore-scripts'])
run(pnpm, ['--filter', '@dreamloom/script-core', 'build'])
run(pnpm, ['--filter', '@dreamloom/web', 'build'])
run(process.execPath, [
  join(desktopDir, 'scripts/ensure-electron-native.mjs'),
  `--platform=${plan.platform}`,
  `--arch=${plan.arch}`,
])
if (stampedVersion !== null) {
  stampPackageVersion(desktopPackagePath, stampedVersion)
  console.log(`[local-build] stamped version ${stampedVersion}`)
}
run(pnpm, ['--filter', '@dreamloom/desktop', 'build'])

const stagedNative = join(desktopDir, 'native/better_sqlite3.node')
requireFile(stagedNative)
if (plan.target === 'win' && !isWindowsX64Binary(readFileSync(stagedNative))) {
  throw new Error(`Staged SQLite binding is not a Windows x64 PE binary: ${stagedNative}`)
}
run(pnpm, ['--filter', '@dreamloom/desktop', 'exec', 'electron-builder', ...plan.builderArgs])

const { version } = JSON.parse(readFileSync(join(desktopDir, 'package.json'), 'utf8'))
const releaseDir = join(desktopDir, 'release')
const isMac = plan.target === 'mac'
const unpackedDir = isMac
  ? join(releaseDir, plan.arch === 'arm64' ? 'mac-arm64' : 'mac')
  : join(releaseDir, 'win-unpacked')
const resourcesDir = isMac
  ? join(unpackedDir, 'DreamHorse.app/Contents/Resources')
  : join(unpackedDir, 'resources')
const unpackedNativeDir = join(resourcesDir, 'app.asar.unpacked')

for (const path of [
  join(resourcesDir, 'web/index.html'),
  join(resourcesDir, 'server-resources/drizzle'),
  join(resourcesDir, 'server-resources/agent-skills'),
  join(unpackedNativeDir, 'dist/main.cjs'),
  join(unpackedNativeDir, 'dist/agent-worker.cjs'),
  join(unpackedNativeDir, 'native/better_sqlite3.node'),
]) {
  requireFile(path)
}

if (plan.target === 'win') {
  const executable = join(unpackedDir, 'DreamHorse.exe')
  const sqlite = join(unpackedNativeDir, 'native/better_sqlite3.node')
  const canvas = join(
    unpackedNativeDir,
    'node_modules/@napi-rs/canvas-win32-x64-msvc/skia.win32-x64-msvc.node',
  )
  for (const path of [executable, sqlite, canvas]) {
    requireFile(path)
    if (!isWindowsX64Binary(readFileSync(path))) {
      throw new Error(`Packaged binary is not Windows x64: ${path}`)
    }
  }
} else {
  const executable = join(unpackedDir, 'DreamHorse.app/Contents/MacOS/DreamHorse')
  const sqlite = join(unpackedNativeDir, 'native/better_sqlite3.node')
  const canvas = join(
    unpackedNativeDir,
    `node_modules/@napi-rs/canvas-darwin-${plan.arch}/skia.darwin-${plan.arch}.node`,
  )
  for (const path of [executable, sqlite, canvas]) {
    requireFile(path)
    if (!isMachOBinaryForArch(readFileSync(path), plan.arch)) {
      throw new Error(`Packaged binary is not macOS ${plan.arch}: ${path}`)
    }
  }
}

const artifacts = isMac
  ? ['dmg', 'zip'].map((ext) =>
      join(releaseDir, `DreamHorse-${version}-mac-${plan.arch}.${ext}`),
    )
  : [join(releaseDir, `DreamHorse-${version}-win-x64.exe`)]
for (const artifact of artifacts) requireFile(artifact)

const checksumPath = join(releaseDir, `SHA256SUMS-local-${plan.target}-${plan.arch}.txt`)
const checksums = artifacts.map((artifact) => `${sha256(artifact)}  ${basename(artifact)}`)
writeFileSync(checksumPath, `${checksums.join('\n')}\n`)

// 只保留最终安装包与校验文件:未压缩目录、blockmap、updater 元数据都是中间产物。
const removed = listReleaseIntermediates(readdirSync(releaseDir))
for (const name of removed) {
  rmSync(join(releaseDir, name), { recursive: true, force: true })
}
if (removed.length > 0) {
  console.log(`\n[local-build] removed ${removed.length} intermediate item(s):\n${removed.join('\n')}`)
}
console.log(`\n[local-build] artifacts ready:\n${artifacts.join('\n')}\n${checksumPath}`)
