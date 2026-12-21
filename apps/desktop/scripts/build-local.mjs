#!/usr/bin/env node
// 一条命令完成本地桌面包：依赖 → Web/main → Electron native → electron-builder → 校验/SHA-256。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  isMachOBinaryForArch,
  isWindowsX64Binary,
  listReleaseIntermediates,
  resolveBuildPlan,
} from './local-build-plan.mjs'
import { resolveLocalBuildVersion } from './set-release-version.mjs'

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
    !arg.startsWith('--tag=') &&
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

const versionOverride = resolveLocalBuildVersion({
  cwd: rootDir,
  tag: readOption('--tag'),
  version: readOption('--version'),
})
const desktopPackage = JSON.parse(readFileSync(join(desktopDir, 'package.json'), 'utf8'))
const version = versionOverride ?? desktopPackage.version

console.log(`[local-build] version ${version}; target ${plan.platform}/${plan.arch}; native ${plan.nativeMode}`)
// pnpm 10.0.0 skips even a frozen install when only patches and the lockfile
// changed. Invalidate its generated freshness marker if Workbench is stale.
const installedLock = join(rootDir, 'node_modules/.pnpm/lock.yaml')
const patches = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8')).pnpm?.patchedDependencies ?? {}
const workbenchPatch = Object.entries(patches).find(([name]) => name.startsWith('@dreamerbird/workbench@'))?.[1]
if (workbenchPatch && (!existsSync(installedLock) || !readFileSync(installedLock, 'utf8').includes(sha256(join(rootDir, workbenchPatch))))) {
  rmSync(join(rootDir, 'node_modules/.pnpm-workspace-state.json'), { force: true })
}
run(pnpm, ['install', '--frozen-lockfile', '--ignore-scripts'])
run(pnpm, ['--filter', '@dreamloom/script-core', 'build'])
run(pnpm, ['--filter', '@dreamloom/web', 'build'])
run(process.execPath, [
  join(desktopDir, 'scripts/ensure-electron-native.mjs'),
  `--platform=${plan.platform}`,
  `--arch=${plan.arch}`,
])
run(pnpm, ['--filter', '@dreamloom/desktop', 'build'])

const stagedNative = join(desktopDir, 'native/better_sqlite3.node')
requireFile(stagedNative)
if (plan.target === 'win' && !isWindowsX64Binary(readFileSync(stagedNative))) {
  throw new Error(`Staged SQLite binding is not a Windows x64 PE binary: ${stagedNative}`)
}

const releaseDir = join(desktopDir, 'release')
const stagingDir = mkdtempSync(join(tmpdir(), 'dreamloom-build-release-'))

try {
  run(pnpm, [
    '--filter', '@dreamloom/desktop', 'exec', 'electron-builder',
    ...plan.builderArgs,
    `--config.extraMetadata.version=${version}`,
    `--config.directories.output=${stagingDir}`,
  ])

  const isMac = plan.target === 'mac'
  const unpackedDir = isMac
    ? join(stagingDir, plan.arch === 'arm64' ? 'mac-arm64' : 'mac')
    : join(stagingDir, 'win-unpacked')
  const resourcesDir = isMac
    ? join(unpackedDir, 'DreamHorse.app/Contents/Resources')
    : join(unpackedDir, 'resources')
  const unpackedNativeDir = join(resourcesDir, 'app.asar.unpacked')

  for (const path of [
    join(resourcesDir, 'web/index.html'),
    join(resourcesDir, 'server-resources/drizzle'),
    join(resourcesDir, 'agent/skills/system/system-operation/references/operations.md'),
    join(resourcesDir, 'agent/skills/system/storyboarding/SKILL.md'),
    join(resourcesDir, 'agent/creative-skill-templates/storyboard-craft/references/lighting.md'),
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

  const artifactNames = isMac
    ? ['dmg', 'zip'].map((ext) => `DreamHorse-${version}-mac-${plan.arch}.${ext}`)
    : [`DreamHorse-${version}-win-x64.exe`]
  const checksums = artifactNames.map((name) => {
    const path = join(stagingDir, name)
    requireFile(path)
    return `${sha256(path)}  ${basename(path)}`
  })

  mkdirSync(releaseDir, { recursive: true })
  const artifacts = artifactNames.map((name) => {
    const path = join(releaseDir, name)
    copyFileSync(join(stagingDir, name), path, constants.COPYFILE_FICLONE)
    return path
  })
  const checksumPath = join(releaseDir, `SHA256SUMS-local-${plan.target}-${plan.arch}.txt`)
  writeFileSync(checksumPath, `${checksums.join('\n')}\n`)

  const removed = listReleaseIntermediates(readdirSync(releaseDir))
  for (const name of removed) {
    rmSync(join(releaseDir, name), { recursive: true, force: true })
  }
  if (removed.length > 0) {
    console.log(`\n[local-build] removed ${removed.length} intermediate item(s):\n${removed.join('\n')}`)
  }
  console.log(`\n[local-build] artifacts ready:\n${artifacts.join('\n')}\n${checksumPath}`)
} finally {
  rmSync(stagingDir, { recursive: true, force: true, maxRetries: 3 })
}
