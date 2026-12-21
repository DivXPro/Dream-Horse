export function resolveBuildPlan({ hostPlatform, hostArch, target, arch }) {
  if (hostPlatform !== 'darwin' && hostPlatform !== 'win32') {
    throw new Error(`Local desktop packaging supports only macOS and Windows hosts (got ${hostPlatform})`)
  }

  const resolvedTarget = target ?? (hostPlatform === 'darwin' ? 'mac' : 'win')
  if (resolvedTarget !== 'mac' && resolvedTarget !== 'win') {
    throw new Error(`Unknown desktop target: ${resolvedTarget}; expected mac or win`)
  }

  if (resolvedTarget === 'mac') {
    if (hostPlatform !== 'darwin') {
      throw new Error('macOS builds require a macOS host')
    }
    const resolvedArch = arch ?? hostArch
    if (resolvedArch !== 'arm64' && resolvedArch !== 'x64') {
      throw new Error(`macOS builds support only arm64 and x64 (got ${resolvedArch})`)
    }
    const native = resolvedArch === hostArch
    return {
      target: 'mac',
      platform: 'darwin',
      arch: resolvedArch,
      // 跨 arch 时用 better-sqlite3 官方 Electron 预编译包,不在本机交叉编译。
      nativeMode: native ? 'compile' : 'prebuilt',
      builderArgs: ['--mac', `--${resolvedArch}`, '--publish', 'never'],
    }
  }

  if (arch !== undefined && arch !== 'x64') {
    throw new Error(`Windows packaging supports only x64 (got ${arch})`)
  }
  if (hostPlatform === 'win32' && hostArch !== 'x64') {
    throw new Error('Native Windows builds require an x64 Windows host')
  }

  return {
    target: 'win',
    platform: 'win32',
    arch: 'x64',
    nativeMode: hostPlatform === 'win32' ? 'compile' : 'prebuilt',
    builderArgs: ['--win', '--x64', '--publish', 'never'],
  }
}

export function isWindowsX64Binary(data) {
  if (data.length < 0x40 || data.toString('binary', 0, 2) !== 'MZ') return false
  const peOffset = data.readUInt32LE(0x3c)
  if (peOffset + 6 > data.length) return false
  return (
    data.toString('binary', peOffset, peOffset + 4) === 'PE\0\0' &&
    data.readUInt16LE(peOffset + 4) === 0x8664
  )
}

const MACH_O_CPU_TYPES = { x64: 0x01000007, arm64: 0x0100000c }

export function isMachOBinaryForArch(data, arch) {
  if (data.length < 8) return false
  // thin Mach-O 64-bit little-endian(magic 0xfeedfacf 的 LE 读出值)。
  return (
    data.readUInt32LE(0) === 0xfeedfacf && data.readUInt32LE(4) === MACH_O_CPU_TYPES[arch]
  )
}

// release/ 里只有最终安装包与校验文件需要保留。未压缩产物目录、差分更新
// blockmap、electron-builder 调试文件与 updater 元数据都是本地构建的中间产物。
const RELEASE_INTERMEDIATE_DIRS = new Set(['win-unpacked', 'mac', 'mac-arm64', 'mac-universal'])

export function listReleaseIntermediates(names) {
  return names.filter(
    (name) =>
      RELEASE_INTERMEDIATE_DIRS.has(name) ||
      // .exe.zip 是 electron-builder 为 Windows 差分更新附带的安装包压缩副本。
      name.endsWith('.exe.zip') ||
      name.endsWith('.blockmap') ||
      name === 'builder-debug.yml' ||
      /^latest(-[a-z0-9-]+)?\.yml$/.test(name),
  )
}
