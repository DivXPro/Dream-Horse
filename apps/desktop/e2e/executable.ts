import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// e2e/ 位于 apps/desktop 下一层。
const desktopDir = join(dirname(fileURLToPath(import.meta.url)), '..')

type PackagedLayout = {
  /** electron-builder 未压缩产物目录(release/ 下)。 */
  unpackedDir: string
  /** 相对 unpackedDir 的可执行文件路径。 */
  binary: string
  /** 缺失时的构建提示。 */
  buildHint: string
}

const PACKAGED_LAYOUTS: Partial<Record<NodeJS.Platform, Partial<Record<string, PackagedLayout>>>> = {
  darwin: {
    arm64: {
      unpackedDir: 'mac-arm64',
      binary: 'DreamHorse.app/Contents/MacOS/DreamHorse',
      buildHint: 'pnpm --filter @dreamloom/desktop package:mac',
    },
    x64: {
      unpackedDir: 'mac',
      binary: 'DreamHorse.app/Contents/MacOS/DreamHorse',
      buildHint: 'pnpm --filter @dreamloom/desktop package:mac',
    },
  },
  win32: {
    x64: {
      unpackedDir: 'win-unpacked',
      binary: 'DreamHorse.exe',
      buildHint: 'pnpm --filter @dreamloom/desktop package:win',
    },
  },
  linux: {
    x64: {
      unpackedDir: 'linux-unpacked',
      binary: 'dreamloom',
      buildHint: 'pnpm --filter @dreamloom/desktop exec electron-builder --linux --publish never',
    },
  },
}

/**
 * 定位当前 platform/arch 的打包可执行文件(未压缩产物,非 zip/dmg)。
 * 产物不存在时抛出带构建提示的错误;测试套件据此整体跳过。
 */
export function findPackagedExecutable(): string {
  const layout = PACKAGED_LAYOUTS[process.platform]?.[process.arch]
  if (!layout) {
    throw new Error(
      `No packaged-app layout known for ${process.platform}/${process.arch}; ` +
        'extend PACKAGED_LAYOUTS in e2e/executable.ts.',
    )
  }
  const unpackedDir = join(desktopDir, 'release', layout.unpackedDir)
  const executable = join(unpackedDir, layout.binary)
  if (!existsSync(executable)) {
    throw new Error(
      `Packaged executable not found: ${executable}\n` +
        `Run "${layout.buildHint}" first to produce the unsigned artifacts.`,
    )
  }
  return executable
}

/** 打包 .app 根目录(macOS),供测试复制到临时目录去 quarantine/重签。 */
export function findPackagedAppDir(): string {
  const executable = findPackagedExecutable()
  if (process.platform === 'darwin') {
    // .../DreamHorse.app/Contents/MacOS/DreamHorse → .../DreamHorse.app
    return join(dirname(executable), '..', '..')
  }
  return dirname(executable)
}
