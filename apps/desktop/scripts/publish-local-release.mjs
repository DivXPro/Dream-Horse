#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const releaseDir = join(rootDir, 'apps/desktop/release')
const releaseRepo = 'DivXPro/Dream-Horse'
const upstreamNotice = join(rootDir, 'apps/web/public/mannequins/UPSTREAM-NOTICE.md')
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
const buildCommands = [
  'package:desktop:mac:arm64',
  'package:desktop:mac:x64',
  'package:desktop:win',
]
const expectedChecksums = {
  'SHA256SUMS-local-mac-arm64.txt': ['mac-arm64.dmg', 'mac-arm64.zip'],
  'SHA256SUMS-local-mac-x64.txt': ['mac-x64.dmg', 'mac-x64.zip'],
  'SHA256SUMS-local-win-x64.txt': ['win-x64.exe'],
}

function parseOptions(args) {
  const options = { version: undefined, notesFile: undefined, help: false }
  for (const arg of args) {
    if (arg === '--help' || arg === '-h') {
      options.help = true
      continue
    }
    if (arg.startsWith('--version=')) {
      options.version = normalizeVersion(arg.slice('--version='.length))
      continue
    }
    if (arg.startsWith('--notes-file=')) {
      options.notesFile = arg.slice('--notes-file='.length)
      continue
    }
    throw new Error(`未知参数：${arg}`)
  }
  return options
}

function normalizeVersion(raw) {
  const version = raw.startsWith('v') ? raw.slice(1) : raw
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error(`版本号必须是稳定版本 X.Y.Z：${raw}`)
  }
  return version
}

function run(command, args, capture = false) {
  return execFileSync(command, args, {
    cwd: rootDir,
    encoding: capture ? 'utf8' : undefined,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
  })
}

function compareVersions(left, right) {
  const leftParts = left.split('.').map(Number)
  const rightParts = right.split('.').map(Number)
  for (let index = 0; index < leftParts.length; index += 1) {
    if (leftParts[index] !== rightParts[index]) return leftParts[index] - rightParts[index]
  }
  return 0
}

function releases() {
  const output = run('gh', [
    'release', 'list', '--repo', releaseRepo, '--limit', '100',
    '--json', 'tagName,isDraft,isPrerelease',
  ], true)
  return JSON.parse(output)
}

function stableReleases(allReleases) {
  return allReleases
    .filter((release) => !release.isDraft && !release.isPrerelease && /^v\d+\.\d+\.\d+$/.test(release.tagName))
    .map((release) => ({ ...release, version: normalizeVersion(release.tagName) }))
    .sort((left, right) => compareVersions(right.version, left.version))
}

function nextPatch(version) {
  const [major, minor, patch] = version.split('.').map(Number)
  return `${major}.${minor}.${patch + 1}`
}

function resolveVersion(requestedVersion, releases) {
  const latestVersion = releases[0]?.version
  const version = requestedVersion ?? (latestVersion ? nextPatch(latestVersion) : '0.1.0')
  if (latestVersion && compareVersions(version, latestVersion) <= 0) {
    throw new Error(`新版本 ${version} 必须高于已发布版本 ${latestVersion}`)
  }
  return version
}

function resolveNotesFile(requestedPath, version) {
  const path = requestedPath
    ? resolve(rootDir, requestedPath)
    : join(releaseDir, `RELEASE-NOTES-v${version}.md`)
  if (!existsSync(path)) {
    throw new Error(`找不到发布说明：${path}`)
  }
  const content = readFileSync(path, 'utf8')
  if (!content.trim()) throw new Error(`发布说明为空：${path}`)
  return { path, content }
}

function artifactNames(version) {
  return [
    `DreamHorse-${version}-mac-arm64.dmg`,
    `DreamHorse-${version}-mac-arm64.zip`,
    `DreamHorse-${version}-mac-x64.dmg`,
    `DreamHorse-${version}-mac-x64.zip`,
    `DreamHorse-${version}-win-x64.exe`,
  ]
}

function fileHash(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function verifyArtifacts(version) {
  const installers = artifactNames(version)
  const checksumFiles = Object.keys(expectedChecksums)
  const names = [...installers, ...checksumFiles, basename(upstreamNotice)]
  for (const name of names) {
    const path = name === basename(upstreamNotice) ? upstreamNotice : join(releaseDir, name)
    if (!existsSync(path)) throw new Error(`发布文件缺失：${path}`)
  }

  for (const [checksumFile, suffixes] of Object.entries(expectedChecksums)) {
    const lines = readFileSync(join(releaseDir, checksumFile), 'utf8').trim().split(/\r?\n/)
    for (const suffix of suffixes) {
      const name = `DreamHorse-${version}-${suffix}`
      const entry = lines.map((line) => line.trim().split(/\s+/)).find((parts) => parts[1] === name)
      if (!entry || entry[0] !== fileHash(join(releaseDir, name))) {
        throw new Error(`SHA-256 校验失败：${name}`)
      }
    }
  }
  return names.map((name) => name === basename(upstreamNotice) ? upstreamNotice : join(releaseDir, name))
}

function copyReleaseNotes(notesPath, version) {
  const target = join(releaseDir, `RELEASE-NOTES-v${version}.md`)
  mkdirSync(releaseDir, { recursive: true })
  if (resolve(notesPath) !== resolve(target)) copyFileSync(notesPath, target)
  return target
}

function verifyPublishedRelease(tag, expectedNames) {
  const output = run('gh', [
    'release', 'view', tag, '--repo', releaseRepo, '--json', 'isDraft,assets',
  ], true)
  const release = JSON.parse(output)
  const actualNames = new Set(release.assets.map((asset) => asset.name))
  const missingNames = expectedNames.filter((name) => !actualNames.has(name))
  if (release.isDraft || missingNames.length > 0) {
    throw new Error(`Release 未完整发布：${missingNames.join(', ') || '仍处于草稿状态'}`)
  }
}

function cleanupOldLocalReleases(version) {
  const patterns = [
    /^DreamHorse-(\d+\.\d+\.\d+)-(?:mac-(?:arm64|x64)\.(?:dmg|zip)|win-x64\.exe)$/,
    /^RELEASE-NOTES-v(\d+\.\d+\.\d+)\.md$/,
  ]
  const removed = []
  for (const name of readdirSync(releaseDir)) {
    for (const pattern of patterns) {
      const match = pattern.exec(name)
      if (!match || match[1] === version) continue
      rmSync(join(releaseDir, name), { force: true })
      removed.push(name)
      break
    }
  }
  if (removed.length > 0) {
    console.log(`\n[release] 已清理旧版本本地产物：\n${removed.join('\n')}`)
  }
}

function printHelp() {
  console.log([
    '用法：pnpm release:desktop [--version=X.Y.Z] [--notes-file=PATH]',
    '',
    '省略 --version 时自动递增 DreamHorse 最新正式版本的补丁号。',
    '省略 --notes-file 时读取 apps/desktop/release/RELEASE-NOTES-vX.Y.Z.md。',
    '发布完成后清理本地旧版本安装包与版本说明。',
  ].join('\n'))
}

function main() {
  if (process.platform !== 'darwin') {
    throw new Error('本地完整发布需要 macOS 主机，以构建 arm64、x64 和 Windows x64 安装包')
  }

  const options = parseOptions(process.argv.slice(2))
  if (options.help) {
    printHelp()
    return
  }

  const login = run('gh', ['api', 'user', '--jq', '.login'], true).trim()
  if (!login) throw new Error('GitHub CLI 未登录，请运行 gh auth login -h github.com')

  const allReleases = releases()
  const version = resolveVersion(options.version, stableReleases(allReleases))
  const tag = `v${version}`
  if (allReleases.some((release) => release.tagName === tag)) {
    throw new Error(`DreamHorse Release 已存在：${tag}`)
  }

  const notes = resolveNotesFile(options.notesFile, version)
  console.log(`[release] GitHub 账号 ${login}；准备发布 ${tag} 到 ${releaseRepo}`)
  console.log(`[release] 发布说明：${notes.path}`)

  for (const command of buildCommands) {
    run(pnpm, [command, `--version=${version}`])
  }

  const assets = verifyArtifacts(version)
  const notesPath = copyReleaseNotes(notes.path, version)
  const expectedNames = assets.map((path) => basename(path))
  run('gh', [
    'release', 'create', tag,
    '--repo', releaseRepo,
    '--title', `Dream Horse ${version}`,
    '--target', 'main',
    '--notes-file', notesPath,
    ...assets,
  ])
  verifyPublishedRelease(tag, expectedNames)
  cleanupOldLocalReleases(version)
  console.log(`\n[release] 发布完成：https://github.com/${releaseRepo}/releases/tag/${tag}`)
}

main()
