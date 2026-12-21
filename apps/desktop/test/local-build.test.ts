import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  isMachOBinaryForArch,
  isWindowsX64Binary,
  listReleaseIntermediates,
  resolveBuildPlan,
} from '../scripts/local-build-plan.mjs'
import {
  isNativeCacheCurrent,
  serializeNativeCache,
} from '../scripts/native-cache.mjs'
import type { NativeCacheMetadata } from '../scripts/native-cache.mjs'

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '../../..')

describe('local desktop build plan', () => {
  it('defaults to the native macOS target', () => {
    expect(resolveBuildPlan({ hostPlatform: 'darwin', hostArch: 'arm64' })).toMatchObject({
      target: 'mac',
      platform: 'darwin',
      arch: 'arm64',
      nativeMode: 'compile',
      builderArgs: ['--mac', '--arm64', '--publish', 'never'],
    })
  })

  it('defaults to the native Windows target', () => {
    expect(resolveBuildPlan({ hostPlatform: 'win32', hostArch: 'x64' })).toMatchObject({
      target: 'win',
      platform: 'win32',
      arch: 'x64',
      nativeMode: 'compile',
      builderArgs: ['--win', '--x64', '--publish', 'never'],
    })
  })

  it('uses the official prebuilt SQLite binary for macOS to Windows builds', () => {
    expect(
      resolveBuildPlan({ hostPlatform: 'darwin', hostArch: 'arm64', target: 'win' }),
    ).toMatchObject({
      target: 'win',
      platform: 'win32',
      arch: 'x64',
      nativeMode: 'prebuilt',
    })
  })

  it('rejects macOS builds on a Windows host', () => {
    expect(() =>
      resolveBuildPlan({ hostPlatform: 'win32', hostArch: 'x64', target: 'mac' }),
    ).toThrow(/macOS builds require a macOS host/)
  })

  it('rejects a native architecture mismatch', () => {
    expect(() =>
      resolveBuildPlan({
        hostPlatform: 'darwin',
        hostArch: 'arm64',
        target: 'mac',
        arch: 'mips' as 'x64',
      }),
    ).toThrow(/macOS builds support only arm64 and x64/)
  })

  it('builds macOS x64 from an arm64 host with the official prebuilt SQLite binary', () => {
    expect(
      resolveBuildPlan({ hostPlatform: 'darwin', hostArch: 'arm64', target: 'mac', arch: 'x64' }),
    ).toMatchObject({
      target: 'mac',
      platform: 'darwin',
      arch: 'x64',
      nativeMode: 'prebuilt',
      builderArgs: ['--mac', '--x64', '--publish', 'never'],
    })
  })

  it('builds macOS arm64 from an x64 host with the official prebuilt SQLite binary', () => {
    expect(
      resolveBuildPlan({ hostPlatform: 'darwin', hostArch: 'x64', target: 'mac', arch: 'arm64' }),
    ).toMatchObject({
      target: 'mac',
      platform: 'darwin',
      arch: 'arm64',
      nativeMode: 'prebuilt',
      builderArgs: ['--mac', '--arm64', '--publish', 'never'],
    })
  })

  it('rejects unsupported host platforms', () => {
    expect(() => resolveBuildPlan({ hostPlatform: 'linux', hostArch: 'x64' })).toThrow(
      /supports only macOS and Windows/,
    )
  })
})

describe('native binding cache metadata', () => {
  const expected: NativeCacheMetadata = {
    electronVersion: '38.8.6',
    platform: 'win32',
    arch: 'x64',
    mode: 'prebuilt',
  }

  it('accepts an exact Electron, platform, architecture and mode match', () => {
    expect(isNativeCacheCurrent(serializeNativeCache(expected), expected)).toBe(true)
  })

  it('rejects a cached binary for another platform', () => {
    const cached = serializeNativeCache({ ...expected, platform: 'darwin', arch: 'arm64' })
    expect(isNativeCacheCurrent(cached, expected)).toBe(false)
  })

  it('rejects a cached binary for another Electron version', () => {
    const cached = serializeNativeCache({ ...expected, electronVersion: '37.0.0' })
    expect(isNativeCacheCurrent(cached, expected)).toBe(false)
  })

  it('rejects legacy version-only cache metadata', () => {
    expect(isNativeCacheCurrent('38.8.6\n', expected)).toBe(false)
  })
})

describe('release intermediate cleanup', () => {
  it('keeps only the Windows installer and checksum', () => {
    const names = [
      'DreamHorse-0.0.0-win-x64.exe',
      'DreamHorse-0.0.0-win-x64.exe.blockmap',
      'DreamHorse-0.0.0-win-x64.exe.zip',
      'win-unpacked',
      'latest.yml',
      'builder-debug.yml',
      'SHA256SUMS-local-win-x64.txt',
    ]
    expect(listReleaseIntermediates(names)).toEqual([
      'DreamHorse-0.0.0-win-x64.exe.blockmap',
      'DreamHorse-0.0.0-win-x64.exe.zip',
      'win-unpacked',
      'latest.yml',
      'builder-debug.yml',
    ])
  })

  it('keeps macOS dmg/zip installers and removes unpacked dirs and blockmaps', () => {
    const names = [
      'DreamHorse-0.0.0-mac-arm64.dmg',
      'DreamHorse-0.0.0-mac-arm64.zip',
      'DreamHorse-0.0.0-mac-arm64.dmg.blockmap',
      'DreamHorse-0.0.0-mac-arm64.zip.blockmap',
      'mac-arm64',
      'latest-mac.yml',
      'builder-debug.yml',
      'SHA256SUMS-local-mac-arm64.txt',
    ]
    expect(listReleaseIntermediates(names)).toEqual([
      'DreamHorse-0.0.0-mac-arm64.dmg.blockmap',
      'DreamHorse-0.0.0-mac-arm64.zip.blockmap',
      'mac-arm64',
      'latest-mac.yml',
      'builder-debug.yml',
    ])
  })

  it('never removes checksum files', () => {
    expect(listReleaseIntermediates(['SHA256SUMS-local-win-x64.txt'])).toEqual([])
  })
})

describe('macOS binary validation', () => {
  function machOWithCpuType(cpuType: number) {
    const data = Buffer.alloc(64)
    data.writeUInt32LE(0xfeedfacf, 0)
    data.writeUInt32LE(cpuType, 4)
    return data
  }

  it('recognizes arm64 and x64 Mach-O binaries', () => {
    expect(isMachOBinaryForArch(machOWithCpuType(0x0100000c), 'arm64')).toBe(true)
    expect(isMachOBinaryForArch(machOWithCpuType(0x01000007), 'x64')).toBe(true)
  })

  it('rejects the other architecture', () => {
    expect(isMachOBinaryForArch(machOWithCpuType(0x0100000c), 'x64')).toBe(false)
    expect(isMachOBinaryForArch(machOWithCpuType(0x01000007), 'arm64')).toBe(false)
  })

  it('rejects a Windows PE binary', () => {
    const data = Buffer.alloc(64)
    data.write('MZ', 0)
    expect(isMachOBinaryForArch(data, 'x64')).toBe(false)
  })
})

describe('Windows x64 binary validation', () => {
  function peWithMachine(machine: number) {
    const data = Buffer.alloc(256)
    data.write('MZ', 0)
    data.writeUInt32LE(0x80, 0x3c)
    data.write('PE\0\0', 0x80, 'binary')
    data.writeUInt16LE(machine, 0x84)
    return data
  }

  it('recognizes a PE32+ x64 binary', () => {
    expect(isWindowsX64Binary(peWithMachine(0x8664))).toBe(true)
  })

  it('rejects a 32-bit PE binary', () => {
    expect(isWindowsX64Binary(peWithMachine(0x14c))).toBe(false)
  })

  it('rejects a Mach-O binary', () => {
    const data = Buffer.alloc(256)
    data.writeUInt32LE(0xfeedfacf, 0)
    expect(isWindowsX64Binary(data)).toBe(false)
  })
})

describe('root build commands', () => {
  it('exposes automatic, Windows and macOS entry points', () => {
    const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'))
    expect(pkg.scripts['package:desktop']).toBe(
      'node scripts/with-temp-dir.mjs node apps/desktop/scripts/build-local.mjs',
    )
    expect(pkg.scripts['package:desktop:win']).toBe(
      'node scripts/with-temp-dir.mjs node apps/desktop/scripts/build-local.mjs --target=win',
    )
    expect(pkg.scripts['package:desktop:mac']).toBe(
      'node scripts/with-temp-dir.mjs node apps/desktop/scripts/build-local.mjs --target=mac',
    )
  })

  it('exposes explicit macOS architecture entry points', () => {
    const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'))
    expect(pkg.scripts['package:desktop:mac:x64']).toBe(
      'node scripts/with-temp-dir.mjs node apps/desktop/scripts/build-local.mjs --target=mac --arch=x64',
    )
    expect(pkg.scripts['package:desktop:mac:arm64']).toBe(
      'node scripts/with-temp-dir.mjs node apps/desktop/scripts/build-local.mjs --target=mac --arch=arm64',
    )
  })

  it('runs tests and e2e suites in disposable temp directories', () => {
    const pkg = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf8'))
    expect(pkg.scripts.test).toBe('node scripts/with-temp-dir.mjs turbo run test')
    expect(pkg.scripts['test:e2e']).toBe(
      'node scripts/with-temp-dir.mjs @playwright/test test',
    )
    expect(pkg.scripts['test:e2e:app']).toBe(
      'node scripts/with-temp-dir.mjs @playwright/test test -c playwright.app.config.ts',
    )
  })
})
