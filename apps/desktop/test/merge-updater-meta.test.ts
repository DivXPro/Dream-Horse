import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { parse, stringify } from 'yaml'
import { mergeUpdateInfoSources } from '../scripts/merge-updater-meta.mjs'

// release job 的 latest-mac.yml 合并逻辑(Critical 修复回归测试):
// electron-builder 在 mac 上不区分 arch 命名 latest-mac.yml,双 arch 必须
// 合并 files[] 后发布,否则一个 arch 的客户端会被提供错误架构的 zip。

const SCRIPT = join(fileURLToPath(import.meta.url), '..', '..', 'scripts', 'merge-updater-meta.mjs')

const ARM64_YML = `version: 1.2.3
files:
  - url: DreamHorse-1.2.3-mac-arm64.zip
    sha512: arm64zipsha512
    size: 100
    blockMapSize: 10
  - url: DreamHorse-1.2.3-mac-arm64.dmg
    sha512: arm64dmgsha512
    size: 200
path: DreamHorse-1.2.3-mac-arm64.zip
sha512: arm64zipsha512
releaseDate: '2026-11-07T02:00:00.000Z'
`

const X64_YML = `version: 1.2.3
files:
  - url: DreamHorse-1.2.3-mac-x64.zip
    sha512: x64zipsha512
    size: 110
path: DreamHorse-1.2.3-mac-x64.zip
sha512: x64zipsha512
releaseDate: '2026-11-07T04:30:00.000Z'
`

const dirs: string[] = []
function fixtureDir(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'merge-updater-meta-'))
  dirs.push(root)
  for (const [name, content] of Object.entries(files)) {
    const file = join(root, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content, 'utf8')
  }
  return root
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('mergeUpdateInfoSources', () => {
  it('merges two same-named latest-mac.yml into one files[] with both arch zips', () => {
    const root = fixtureDir({
      'mac-arm64/latest-mac.yml': ARM64_YML,
      'mac-x64/latest-mac.yml': X64_YML,
    })
    const { merged, files } = mergeUpdateInfoSources(
      'latest-mac.yml',
      [join(root, 'mac-arm64/latest-mac.yml'), join(root, 'mac-x64/latest-mac.yml')],
      ['arm64', 'x64'],
    )

    const urls = files.map((f) => f.url)
    expect(urls).toContain('DreamHorse-1.2.3-mac-arm64.zip')
    expect(urls).toContain('DreamHorse-1.2.3-mac-x64.zip')
    expect(urls).toHaveLength(3)
    // zip 条目排在 dmg 之前,与 electron-builder 的排序约定一致。
    expect(urls[0]).toBe('DreamHorse-1.2.3-mac-arm64.zip')
    expect(merged.version).toBe('1.2.3')
    // 1.x 兼容字段指向第一个 zip 条目。
    expect(merged.path).toBe('DreamHorse-1.2.3-mac-arm64.zip')
    // releaseDate 取各来源中最新的一份。
    expect(merged.releaseDate).toBe('2026-11-07T04:30:00.000Z')
    // 序列化后仍是标准 YAML:重新 parse 结构不变(electron-updater 用 js-yaml 读)。
    const roundTrip = parse(stringify(merged)) as { files: unknown[] }
    expect(roundTrip.files).toHaveLength(3)
  })

  it('fails verification when a required arch zip is missing from the merge', () => {
    const root = fixtureDir({ 'mac-arm64/latest-mac.yml': ARM64_YML })
    expect(() =>
      mergeUpdateInfoSources('latest-mac.yml', [join(root, 'mac-arm64/latest-mac.yml')], [
        'arm64',
        'x64',
      ]),
    ).toThrow(/x64/)
  })

  it('rejects mismatched versions across platform jobs', () => {
    const root = fixtureDir({
      'mac-arm64/latest-mac.yml': ARM64_YML,
      'mac-x64/latest-mac.yml': X64_YML.replaceAll('1.2.3', '9.9.9'),
    })
    expect(() =>
      mergeUpdateInfoSources(
        'latest-mac.yml',
        [join(root, 'mac-arm64/latest-mac.yml'), join(root, 'mac-x64/latest-mac.yml')],
        [],
      ),
    ).toThrow(/version 不一致/)
  })

  it('single-source merge passes entries through untouched (Windows latest.yml)', () => {
    const root = fixtureDir({
      'win-x64/latest.yml': X64_YML.replaceAll('-mac-x64', '-win-x64'),
    })
    const { merged } = mergeUpdateInfoSources(
      'latest.yml',
      [join(root, 'win-x64/latest.yml')],
      [],
    )
    expect(merged.files).toHaveLength(1)
    expect(merged.path).toBe('DreamHorse-1.2.3-win-x64.zip')
  })
})

describe('merge-updater-meta end-to-end', () => {
  it('writes merged latest-mac.yml and passthrough latest.yml to out dir', () => {
    const root = fixtureDir({
      'mac-arm64/latest-mac.yml': ARM64_YML,
      'mac-x64/latest-mac.yml': X64_YML,
      'win-x64/latest.yml': X64_YML.replaceAll('-mac-x64', '-win-x64'),
    })
    const out = mkdtempSync(join(tmpdir(), 'merge-updater-meta-out-'))
    dirs.push(out)

    execFileSync(process.execPath, [SCRIPT, root, out, '--require-archs', 'arm64,x64'], {
      stdio: 'pipe',
    })

    const mergedMac = parse(readFileSync(join(out, 'latest-mac.yml'), 'utf8')) as {
      files: { url: string }[]
    }
    const urls = mergedMac.files.map((f) => f.url)
    expect(urls).toContain('DreamHorse-1.2.3-mac-arm64.zip')
    expect(urls).toContain('DreamHorse-1.2.3-mac-x64.zip')
    expect(readFileSync(join(out, 'latest.yml'), 'utf8')).toContain('DreamHorse-1.2.3-win-x64.zip')
  })

  it('exits non-zero when a required arch zip is missing', () => {
    const root = fixtureDir({ 'mac-arm64/latest-mac.yml': ARM64_YML })
    const out = mkdtempSync(join(tmpdir(), 'merge-updater-meta-out-'))
    dirs.push(out)

    expect(() =>
      execFileSync(process.execPath, [SCRIPT, root, out, '--require-archs', 'arm64,x64'], {
        stdio: 'pipe',
      }),
    ).toThrow()
  })
})
