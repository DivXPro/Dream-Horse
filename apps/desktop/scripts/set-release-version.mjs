#!/usr/bin/env node
// 发布版本以 git tag 为唯一真源:CI 在打包前调用本脚本,把 vX.Y.Z 写入
// apps/desktop/package.json。electron-builder 的产物名与 latest-*.yml、
// 运行期 app.getVersion() 都读这个值,因此三处天然一致。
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
