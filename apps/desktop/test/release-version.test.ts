import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import {
  parseLocalVersion,
  parseReleaseTag,
  resolveLocalBuildVersion,
  stampPackageVersion,
} from '../scripts/set-release-version.mjs'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

test('accepts stable vX.Y.Z tags and returns the bare version', () => {
  expect(parseReleaseTag('v1.2.3')).toBe('1.2.3')
  expect(parseReleaseTag('v0.0.1')).toBe('0.0.1')
})

test('rejects anything but a stable vX.Y.Z tag', () => {
  const invalid = [
    '1.2.3',
    'v1.2',
    'v1.2.3.4',
    'v1.2.3-beta.1',
    'v01.2.3',
    'v1.02.3',
    'v1.2.03',
    'release-1.2.3',
  ]
  for (const tag of invalid) {
    expect(() => parseReleaseTag(tag), tag).toThrow(/stable vX\.Y\.Z/)
  }
})

test('accepts a local --version with or without a leading v', () => {
  expect(parseLocalVersion('1.2.3')).toBe('1.2.3')
  expect(parseLocalVersion('v1.2.3')).toBe('1.2.3')
  expect(() => parseLocalVersion('1.2')).toThrow(/stable vX\.Y\.Z/)
})

test('uses stable tags on the checked-out commit for local release builds', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'release-tags-'))
  dirs.push(cwd)
  const git = (...args: string[]) => execFileSync('git', args, { cwd })
  const commit = () => git(
    '-c', 'user.name=Test', '-c', 'user.email=test@example.com',
    '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-m', 'Build fixture',
  )
  git('init', '--quiet')
  commit()
  git('tag', 'v0.2.0')
  commit()
  git('tag', 'ocr-runtime-v1')
  expect(resolveLocalBuildVersion({ cwd })).toBeNull()
  expect(() => resolveLocalBuildVersion({ cwd, tag: 'v0.2.0' })).toThrow(/HEAD/)

  git('tag', 'v0.2.1')
  expect(resolveLocalBuildVersion({ cwd })).toBe('0.2.1')
  expect(() => resolveLocalBuildVersion({ cwd, version: '0.2.2' })).toThrow(/tag/i)
  git('tag', 'v0.3.0')
  expect(() => resolveLocalBuildVersion({ cwd })).toThrow(/--tag/)
  expect(resolveLocalBuildVersion({ cwd, tag: 'v0.2.1' })).toBe('0.2.1')
})

test('stamps the version into package.json without dropping other fields', () => {
  const dir = mkdtempSync(join(tmpdir(), 'release-version-'))
  dirs.push(dir)
  const file = join(dir, 'package.json')
  writeFileSync(file, JSON.stringify({ name: 'x', version: '0.0.0', private: true }))
  stampPackageVersion(file, '1.2.3')
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
    name: 'x',
    version: '1.2.3',
    private: true,
  })
})
