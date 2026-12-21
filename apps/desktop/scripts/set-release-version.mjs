#!/usr/bin/env node
// 正式发布版本以 git tag 为准:CI 在打包前把 vX.Y.Z 写入 package.json;
// 本地构建通过 electron-builder extraMetadata 注入同一版本,不改工作区。
// 产物名、latest-*.yml 与运行期 app.getVersion() 因此天然一致。
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** 只接受稳定的 `vX.Y.Z`:不接受预发布、不带 v、两位版本或前导零。 */
const STABLE_TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

export function parseReleaseTag(tag) {
  const match = STABLE_TAG.exec(tag)
  if (!match) {
    throw new Error(`release tag must be a stable vX.Y.Z tag, got ${JSON.stringify(tag)}`)
  }
  return `${match[1]}.${match[2]}.${match[3]}`
}

/** 本地打包允许 `--version=1.2.3` 或 `--version=v1.2.3`,统一成裸版本。 */
export function parseLocalVersion(raw) {
  return parseReleaseTag(raw.startsWith('v') ? raw : `v${raw}`)
}

export function resolveLocalBuildVersion({ cwd, tag, version }) {
  const tags = execFileSync('git', ['tag', '--points-at', 'HEAD'], { cwd, encoding: 'utf8' })
    .split(/\r?\n/)
    .filter((candidate) => STABLE_TAG.test(candidate))

  if (tag !== undefined) {
    if (version !== undefined) throw new Error('--tag and --version cannot be combined')
    const releaseVersion = parseReleaseTag(tag)
    if (!tags.includes(tag)) throw new Error(`Release tag ${tag} must point at HEAD`)
    return releaseVersion
  }
  if (tags.length > 1) {
    throw new Error(`Multiple release tags point at HEAD: ${tags.join(', ')}. Select one with --tag=vX.Y.Z`)
  }
  if (tags.length === 1) {
    if (version !== undefined) throw new Error('A release tag already specifies the version for HEAD')
    return parseReleaseTag(tags[0])
  }
  return version === undefined ? null : parseLocalVersion(version)
}

export function stampPackageVersion(pkgPath, version) {
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  pkg.version = version
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`)
}

const invokedDirectly =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url

if (invokedDirectly) {
  const tag = process.argv[2]
  if (!tag) {
    console.error('usage: set-release-version.mjs vX.Y.Z')
    process.exit(2)
  }
  try {
    const version = parseReleaseTag(tag)
    const pkgPath = fileURLToPath(new URL('../package.json', import.meta.url))
    stampPackageVersion(pkgPath, version)
    console.log(`[release] stamped apps/desktop/package.json with ${version}`)
  } catch (error) {
    console.error(`[release] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
