#!/usr/bin/env node
// 为 Electron 准备 better-sqlite3 的独立副本，不改动 dev/vitest 使用的 Node 绑定。
// 原生构建在本机编译；macOS → Windows x64 使用 better-sqlite3 官方 Electron 预编译包。
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isNativeCacheCurrent, serializeNativeCache } from './native-cache.mjs'

const require = createRequire(import.meta.url)
const desktopDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const nativeDir = join(desktopDir, 'native')
const artifact = join(nativeDir, 'better_sqlite3.node')
const versionFile = join(nativeDir, 'electron-version.txt')

function readOption(name, fallback) {
  const prefix = `${name}=`
  const arg = process.argv.slice(2).find((value) => value.startsWith(prefix))
  return arg === undefined ? fallback : arg.slice(prefix.length)
}

const targetPlatform = readOption('--platform', process.platform)
const targetArch = readOption('--arch', process.arch)
const mode = targetPlatform === process.platform && targetArch === process.arch ? 'compile' : 'prebuilt'
// macOS 主机可为 Windows x64 或另一 macOS arch 使用官方预编译模块。
const prebuiltSupported =
  process.platform === 'darwin' &&
  ((targetPlatform === 'win32' && targetArch === 'x64') ||
    (targetPlatform === 'darwin' && (targetArch === 'arm64' || targetArch === 'x64')))
if (mode === 'prebuilt' && !prebuiltSupported) {
  console.error(`[desktop] unsupported native target ${targetPlatform}/${targetArch} on ${process.platform}/${process.arch}`)
  process.exit(1)
}

const electronVersion = require('electron/package.json').version
const metadata = { electronVersion, platform: targetPlatform, arch: targetArch, mode }
if (existsSync(artifact) && existsSync(versionFile)) {
  const cached = readFileSync(versionFile, 'utf8')
  if (isNativeCacheCurrent(cached, metadata)) {
    console.log(`[desktop] native binding ready (electron ${electronVersion}, ${targetPlatform}/${targetArch}, ${mode})`)
    process.exit(0)
  }
  console.log(`[desktop] native cache does not match electron ${electronVersion}, ${targetPlatform}/${targetArch}, ${mode}; rebuilding`)
}

// require.resolve('better-sqlite3') 指向 lib/ 深处，向上找到包根。
let sqlitePkgDir = dirname(require.resolve('better-sqlite3'))
while (sqlitePkgDir !== dirname(sqlitePkgDir)) {
  const manifest = join(sqlitePkgDir, 'package.json')
  if (
    existsSync(manifest) &&
    JSON.parse(readFileSync(manifest, 'utf8')).name === 'better-sqlite3'
  ) {
    break
  }
  sqlitePkgDir = dirname(sqlitePkgDir)
}
const scratch = mkdtempSync(join(tmpdir(), 'dreamloom-build-sqlite-'))

try {
  if (mode === 'prebuilt') {
    console.log(`[desktop] downloading better-sqlite3 for electron ${electronVersion}, ${targetPlatform}/${targetArch} ...`)
    copyFileSync(join(sqlitePkgDir, 'package.json'), join(scratch, 'package.json'))
    const sqliteRequire = createRequire(join(sqlitePkgDir, 'package.json'))
    const prebuildJs = sqliteRequire.resolve('prebuild-install/bin.js')
    execFileSync(
      process.execPath,
      [
        prebuildJs,
        '--runtime=electron',
        `--target=${electronVersion}`,
        `--platform=${targetPlatform}`,
        `--arch=${targetArch}`,
      ],
      { cwd: scratch, stdio: 'inherit', env: process.env },
    )
  } else {
    console.log(`[desktop] compiling better-sqlite3 for electron ${electronVersion}, ${targetPlatform}/${targetArch} ...`)
    for (const entry of ['package.json', 'binding.gyp', 'src', 'deps']) {
      cpSync(join(sqlitePkgDir, entry), join(scratch, entry), { recursive: true })
    }
    const gypJs = require.resolve('node-gyp/bin/node-gyp.js')
    execFileSync(
      process.execPath,
      [
        gypJs,
        'rebuild',
        '--release',
        `--target=${electronVersion}`,
        `--arch=${targetArch}`,
        '--dist-url=https://electronjs.org/headers',
      ],
      { cwd: scratch, stdio: 'inherit', env: process.env },
    )
  }
  const built = join(scratch, 'build', 'Release', 'better_sqlite3.node')
  if (!existsSync(built)) throw new Error(`[desktop] native preparation ended without artifact: ${built}`)
  mkdirSync(nativeDir, { recursive: true })
  copyFileSync(built, artifact)
  writeFileSync(versionFile, serializeNativeCache(metadata))
  console.log(`[desktop] wrote ${artifact}`)
} catch (error) {
  console.error(error.message)
  console.error(
    mode === 'prebuilt'
      ? '[desktop] Windows 预编译模块下载失败：请检查 GitHub Releases 网络访问，以及 better-sqlite3 是否提供当前 Electron ABI。'
      : '[desktop] better-sqlite3 编译失败：macOS 需要 Xcode CLT，Windows 需要 Visual Studio C++ Build Tools；两者均需要 python3。',
  )
  process.exitCode = 1
} finally {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 3 })
}
