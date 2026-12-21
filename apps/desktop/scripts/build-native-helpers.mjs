import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// 构建随包分发的 OCR helper:
// - native/windows-ocr.ps1:PowerShell 脚本,所有平台都直接复制;
// - native/vision-ocr:macOS 专用,编译 arm64 + x86_64 后 lipo 成 universal binary。

/** 统一用正斜杠拼接:计划在 Windows CI 上也保持一致,Node 的 fs API 两种分隔符都接受。 */
function planPath(pkgDir, ...parts) {
  return [pkgDir.replace(/\\/g, '/').replace(/\/+$/, ''), ...parts].join('/')
}

/**
 * 纯函数:描述某平台需要产出哪些 helper,供测试断言。
 * @param {NodeJS.Platform} platform
 * @param {string} pkgDir apps/desktop 目录
 */
export function helperBuildPlan(platform, pkgDir) {
  return {
    copy: [
      {
        from: planPath(pkgDir, 'native-src', 'windows-ocr.ps1'),
        to: planPath(pkgDir, 'native', 'windows-ocr.ps1'),
      },
    ],
    vision:
      platform === 'darwin'
        ? {
            source: planPath(pkgDir, 'native-src', 'vision-ocr.swift'),
            output: planPath(pkgDir, 'native', 'vision-ocr'),
            archs: ['arm64', 'x86_64'],
          }
        : null,
  }
}

/** 复制平台无关的 helper;源文件缺失必须让构建失败,否则 Windows 包会静默缺脚本。 */
function copyHelpers(plan) {
  for (const { from, to } of plan.copy) {
    if (!existsSync(from)) {
      throw new Error(`[native-helpers] missing required helper source: ${from}`)
    }
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(from, to)
  }
}

/** 用 Xcode CLT 的 swiftc 编译两个架构,再 lipo 成 universal binary。 */
function buildVisionHelper(vision) {
  let swiftc
  let sdkPath
  try {
    swiftc = execFileSync('xcrun', ['--find', 'swiftc'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
    // 直接调用工具链里的 swiftc 时必须显式给 SDK,否则找不到 macOS 11 的标准库。
    sdkPath = execFileSync('xcrun', ['--show-sdk-path', '--sdk', 'macosx'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  } catch {
    throw new Error('Xcode Command Line Tools are required to build the Vision OCR helper')
  }

  const workDir = mkdtempSync(join(tmpdir(), 'dreamloom-vision-ocr-'))
  try {
    const slices = vision.archs.map((arch) => {
      const outfile = join(workDir, `vision-ocr-${arch}`)
      // Swift 6 语言模式在 arm64 上把标准库最低版本抬到 macOS 12;
      // 显式选用 Swift 5 模式,两个架构才能都保持 macOS 11 部署目标。
      execFileSync(
        swiftc,
        [
          '-O',
          '-swift-version',
          '5',
          '-sdk',
          sdkPath,
          '-target',
          `${arch}-apple-macosx11.0`,
          vision.source,
          '-o',
          outfile,
        ],
        { stdio: 'inherit' },
      )
      return outfile
    })
    mkdirSync(dirname(vision.output), { recursive: true })
    execFileSync('lipo', ['-create', ...slices, '-output', vision.output], { stdio: 'inherit' })
    chmodSync(vision.output, 0o755)
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

function main() {
  const pkgDir = dirname(dirname(fileURLToPath(import.meta.url)))
  const plan = helperBuildPlan(process.platform, pkgDir)

  mkdirSync(join(pkgDir, 'native'), { recursive: true })
  copyHelpers(plan)

  // 非 darwin 平台没有 Vision,静默跳过。
  if (plan.vision) {
    buildVisionHelper(plan.vision)
    console.log(`[native-helpers] built ${plan.vision.output}`)
    const distDir = join(pkgDir, 'dist')
    mkdirSync(distDir, { recursive: true })
    execFileSync('xcrun', [
      '--sdk', 'macosx', 'clang', '-bundle', '-arch', 'arm64', '-arch', 'x86_64',
      '-mmacosx-version-min=11.0', '-fobjc-arc', '-undefined', 'dynamic_lookup', '-framework', 'AppKit', '-framework', 'QuartzCore',
      '-I', join(dirname(realpathSync(process.execPath)), '../include/node'),
      join(pkgDir, 'native-src', 'hold-to-quit.m'), '-o', join(distDir, 'hold-to-quit.node'),
    ], { stdio: 'inherit' })
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) main()
