import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// 构建随按需安装下发的 tesseract 运行时资产(见 docs/desktop-ocr-assets.md)。
//
// 产出的归档布局必须和 server 端 provisioner 的解析逻辑一致:
// - darwin: bin/tesseract + lib/*.dylib + share/tessdata/*.traineddata
// - win32 : tesseract.exe + *.dll + tessdata/*.traineddata
//
// 纯函数 assetKey/buildManifest 供测试直接导入;所有文件系统/命令行工作都留在
// main() 里,只有直接运行本文件时才执行(与 build-native-helpers.mjs 一致)。

/** 运行时随包下发的语言。改这里要同步 provisioner 的期望与文档。 */
export const OCR_LANGUAGES = ['eng', 'chi_sim']

/** 默认发布仓库;与 server 的 DEFAULT_OCR_MANIFEST_URL 保持同源。 */
const DEFAULT_RELEASE_BASE = 'https://github.com/DivXPro/Dream-Horse/releases/download'
const DEFAULT_VERSION = '1'

/** 系统提供的库不随包复制,避免把 OS 私有/签名组件打进归档。 */
const SYSTEM_PREFIXES = ['/usr/lib/', '/System/']

/**
 * 资产键:`<platform>-<arch>`,server 端先按它精确匹配,再退回平台名。
 * @param {string} platform
 * @param {string} arch
 */
export function assetKey(platform, arch) {
  return `${platform}-${arch}`
}

/** 某个版本对应的 GitHub Release 下载目录。 */
export function releaseBaseUrl(version, repositoryBase = DEFAULT_RELEASE_BASE) {
  return `${repositoryBase.replace(/\/+$/, '')}/ocr-runtime-v${version}`
}

/**
 * 由归档条目生成清单。`url` 统一是 `<baseUrl>/<file>`,sha256 小写。
 * @param {string} version
 * @param {string} baseUrl 发布目录(不含文件名)
 * @param {Array<{key: string, file: string, sha256: string, format: 'tar.gz' | 'zip', bin: string, libDir?: string, tessdataDir: string, languages: string[]}>} entries
 */
export function buildManifest(version, baseUrl, entries) {
  const base = String(baseUrl).replace(/\/+$/, '')
  /** @type {Record<string, object>} */
  const assets = {}
  for (const entry of entries) {
    const key = entry.key || assetKey(entry.platform, entry.arch)
    if (!key || key === 'undefined-undefined') {
      throw new Error('manifest entry is missing an asset key')
    }
    assets[key] = {
      url: `${base}/${entry.file}`,
      sha256: String(entry.sha256).toLowerCase(),
      format: entry.format,
      bin: entry.bin,
      ...(entry.libDir === undefined ? {} : { libDir: entry.libDir }),
      tessdataDir: entry.tessdataDir,
      languages: [...entry.languages],
    }
  }
  return { version, assets }
}

/** 递归收集清单片段并合并成一个清单(CI 的 release job 使用)。 */
export function mergeManifests(version, manifests) {
  /** @type {Record<string, object>} */
  const assets = {}
  for (const manifest of manifests) {
    if (manifest.version !== version) {
      throw new Error(
        `manifest version mismatch: expected ${version}, got ${String(manifest.version)}`,
      )
    }
    for (const [key, asset] of Object.entries(manifest.assets)) {
      const existing = assets[key]
      if (existing && existing.sha256 !== asset.sha256) {
        throw new Error(`conflicting manifest entries for ${key}`)
      }
      assets[key] = asset
    }
  }
  return { version, assets }
}

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  })
}

function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

// ---------------------------------------------------------------------------
// darwin
// ---------------------------------------------------------------------------

/** `brew --prefix tesseract`,失败时给出可操作的错误。 */
function brewTesseractPrefix() {
  let prefix
  try {
    prefix = run('brew', ['--prefix', 'tesseract']).trim()
  } catch (error) {
    throw new Error(
      `failed to locate Homebrew tesseract (run "brew install tesseract tesseract-lang"): ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (!prefix || !existsSync(join(prefix, 'bin', 'tesseract'))) {
    throw new Error(
      `Homebrew tesseract not found at ${prefix || '<empty>'}; run "brew install tesseract tesseract-lang"`,
    )
  }
  return prefix
}

/** 解析 otool -L 列出的 install name(去除版本信息与首行自引用)。 */
function otoolDependencies(file) {
  let output
  try {
    output = run('otool', ['-L', file])
  } catch (error) {
    throw new Error(
      `failed to inspect ${file} with otool: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  return output
    .split('\n')
    .slice(1)
    .map((line) => line.trim().replace(/\s+\(compatibility version .*$/, ''))
    .filter(Boolean)
}

/** 读取 Mach-O 的 LC_RPATH,用于解析 @rpath/... 依赖。 */
function loaderRpaths(file) {
  const output = run('otool', ['-l', file])
  const rpaths = []
  for (const line of output.split('\n')) {
    const match = /^\s*path (.+) \(offset \d+\)\s*$/.exec(line)
    if (match) rpaths.push(match[1])
  }
  return rpaths
}

/** 把 @loader_path/@executable_path 依赖解析成绝对路径;系统路径保持原样。 */
function resolveDependency(file, dependency) {
  if (dependency.startsWith('@loader_path/')) {
    return resolve(dirname(file), dependency.slice('@loader_path/'.length))
  }
  if (dependency.startsWith('@executable_path/')) {
    return resolve(dirname(file), dependency.slice('@executable_path/'.length))
  }
  if (dependency.startsWith('@rpath/')) {
    const name = dependency.slice('@rpath/'.length)
    for (const rpath of loaderRpaths(file)) {
      let base = rpath
      if (base.startsWith('@loader_path')) {
        // slice 后可能以 '/' 开头,用 join 以免被当成绝对路径重置。
        base = join(dirname(file), base.slice('@loader_path'.length))
      } else if (base.startsWith('@executable_path')) {
        base = join(dirname(file), base.slice('@executable_path'.length))
      } else if (!base.startsWith('/')) {
        continue
      }
      const candidate = resolve(base, name)
      if (existsSync(candidate)) return candidate
    }
    return null
  }
  if (dependency.startsWith('/')) return dependency
  return null
}

function isSystemLibrary(path) {
  return SYSTEM_PREFIXES.some((prefix) => path.startsWith(prefix))
}

/**
 * 依赖分类(纯函数,供测试):系统库跳过,其余必须打进 lib/,解析失败必须让构建失败。
 * @param {string | null} resolvedPath `resolveDependency` 的结果
 * @returns {'system' | 'bundled' | 'unresolved'}
 */
export function classifyDependency(resolvedPath) {
  if (resolvedPath === null) return 'unresolved'
  return isSystemLibrary(resolvedPath) ? 'system' : 'bundled'
}

/**
 * 递归收集可执行文件依赖的 Homebrew dylib(含传递依赖),按 basename 建索引。
 * 任何非系统依赖解析失败都直接抛错:带悬空 load command 的归档一旦发布不可修改。
 * @returns {Map<string, string>} basename -> 源文件绝对路径
 */
function collectDylibs(binary) {
  /** @type {Map<string, string>} */
  const dylibs = new Map()
  const visited = new Set()
  const queue = [binary]
  while (queue.length > 0) {
    const current = queue.shift()
    let key
    try {
      key = realpathSync(current)
    } catch {
      key = current
    }
    if (visited.has(key)) continue
    visited.add(key)

    for (const dependency of otoolDependencies(current)) {
      const resolved = resolveDependency(current, dependency)
      const kind = classifyDependency(resolved)
      if (kind === 'system') continue
      if (kind === 'unresolved') {
        throw new Error(
          `unresolved dylib dependency ${dependency} referenced by ${current}; ` +
            'refusing to build a bundle with dangling load commands',
        )
      }
      if (!existsSync(resolved)) {
        throw new Error(`missing dylib dependency ${dependency} referenced by ${current}`)
      }
      const name = basename(resolved)
      const existing = dylibs.get(name)
      if (existing) {
        if (realpathSync(existing) !== realpathSync(resolved)) {
          throw new Error(`dylib name collision: ${existing} vs ${resolved}`)
        }
        continue
      }
      dylibs.set(name, resolved)
      queue.push(resolved)
    }
  }
  return dylibs
}

/** 归档内所有库的引用路径;dylib 位于 lib/,`../lib` 对两类文件都解析到同一目录。 */
function libraryReference(name) {
  return `@loader_path/../lib/${name}`
}

/**
 * 重写一个 Mach-O 的依赖路径;若传了 ownName 同时把 dylib 的 install name 改成
 * 相对路径。所有修改完成后由 codesign 重新做 ad-hoc 签名(arm64 必需)。
 */
function rewriteMachO(file, dylibs, ownName) {
  const changes = []
  const dependencies = otoolDependencies(file)
  for (const [index, dependency] of dependencies.entries()) {
    // dylib 的 otool 首行是它自己的 install name,不是加载命令,不能 -change。
    if (index === 0 && ownName && basename(dependency) === ownName) continue
    const resolved = resolveDependency(file, dependency)
    const kind = classifyDependency(resolved)
    if (kind === 'system') continue
    if (kind === 'unresolved') {
      throw new Error(
        `unresolved dylib dependency ${dependency} referenced by ${file}; ` +
          'refusing to write a dangling load command',
      )
    }
    const name = basename(resolved)
    if (!dylibs.has(name)) {
      throw new Error(
        `dylib dependency ${dependency} referenced by ${file} was not collected into the bundle`,
      )
    }
    const target = libraryReference(name)
    if (dependency !== target) changes.push('-change', dependency, target)
  }

  const args = [...changes]
  if (ownName) args.push('-id', libraryReference(ownName))
  if (args.length === 0) return
  args.push(file)
  run('install_name_tool', args)
}

function signAdHoc(file) {
  run('codesign', ['--force', '--sign', '-', file])
}

/** 在临时目录里拼出 darwin 布局,打包成 tar.gz,返回归档路径。 */
function buildDarwinBundle({ arch, out }) {
  const prefix = brewTesseractPrefix()
  const key = assetKey('darwin', arch)
  const stage = mkdtempSync(join(tmpdir(), `dreamloom-ocr-${key}-`))
  try {
    const binDir = join(stage, 'bin')
    const libDir = join(stage, 'lib')
    const tessdataDir = join(stage, 'share', 'tessdata')
    mkdirSync(binDir, { recursive: true })
    mkdirSync(libDir, { recursive: true })
    mkdirSync(tessdataDir, { recursive: true })

    const sourceBin = join(prefix, 'bin', 'tesseract')
    const targetBin = join(binDir, 'tesseract')
    copyFileSync(sourceBin, targetBin)
    chmodSync(targetBin, 0o755)

    const dylibs = collectDylibs(sourceBin)
    for (const [name, source] of dylibs) {
      const target = join(libDir, name)
      copyFileSync(source, target)
      // 源 dylib 常为只读;install_name_tool 需要可写。
      chmodSync(target, 0o755)
      console.log(`[ocr-assets] bundling ${name}`)
    }

    rewriteMachO(targetBin, dylibs, null)
    for (const name of dylibs.keys()) {
      rewriteMachO(join(libDir, name), dylibs, name)
    }

    signAdHoc(targetBin)
    for (const name of dylibs.keys()) signAdHoc(join(libDir, name))

    for (const language of OCR_LANGUAGES) {
      const source = join(prefix, 'share', 'tessdata', `${language}.traineddata`)
      if (!existsSync(source)) {
        throw new Error(
          `missing ${language}.traineddata under ${join(prefix, 'share', 'tessdata')}; run "brew install tesseract-lang"`,
        )
      }
      copyFileSync(source, join(tessdataDir, `${language}.traineddata`))
    }

    const archive = join(out, `tesseract-${key}.tar.gz`)
    run('tar', ['czf', archive, '-C', stage, '.'], { stdio: 'inherit' })
    return {
      archive,
      entry: {
        key,
        file: basename(archive),
        sha256: sha256File(archive),
        format: 'tar.gz',
        bin: 'bin/tesseract',
        libDir: 'lib',
        tessdataDir: 'share/tessdata',
        languages: OCR_LANGUAGES,
      },
    }
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// win32
// ---------------------------------------------------------------------------

/** 在临时目录里拼出 Windows 布局(exe + DLL + 指定语言的 traineddata),打成 zip。 */
function buildWindowsBundle({ arch, out, prefix }) {
  const source = prefix || process.env['TESSERACT_INSTALL_DIR'] || 'C:\\Program Files\\Tesseract-OCR'
  if (!existsSync(source)) {
    throw new Error(`Tesseract install directory not found: ${source}`)
  }
  const key = assetKey('win32', arch)
  const stage = mkdtempSync(join(tmpdir(), `dreamloom-ocr-${key}-`))
  try {
    const binaries = readdirSync(source, { withFileTypes: true }).filter(
      (entry) => entry.isFile() && /\.(exe|dll)$/i.test(entry.name),
    )
    if (!binaries.some((entry) => entry.name.toLowerCase() === 'tesseract.exe')) {
      throw new Error(`tesseract.exe not found in ${source}`)
    }
    for (const entry of binaries) {
      copyFileSync(join(source, entry.name), join(stage, entry.name))
    }

    const tessdataDir = join(stage, 'tessdata')
    mkdirSync(tessdataDir, { recursive: true })
    for (const language of OCR_LANGUAGES) {
      const sourceFile = join(source, 'tessdata', `${language}.traineddata`)
      if (!existsSync(sourceFile)) {
        throw new Error(
          `missing ${language}.traineddata under ${join(source, 'tessdata')}; add the language pack before building`,
        )
      }
      copyFileSync(sourceFile, join(tessdataDir, `${language}.traineddata`))
    }

    const archive = join(out, `tesseract-${key}.zip`)
    // 不能依赖 PowerShell 的 .NET 版本差异,统一走系统自带的 Compress-Archive。
    const script = [
      `Compress-Archive -Path ${psQuote(join(stage, '*'))}`,
      `-DestinationPath ${psQuote(archive)} -Force`,
    ].join(' ')
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'inherit' })
    return {
      archive,
      entry: {
        key,
        file: basename(archive),
        sha256: sha256File(archive),
        format: 'zip',
        bin: 'tesseract.exe',
        libDir: '.',
        tessdataDir: 'tessdata',
        languages: OCR_LANGUAGES,
      },
    }
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const options = {}
  for (const arg of argv) {
    if (!arg.startsWith('--')) throw new Error(`unexpected argument: ${arg}`)
    const separator = arg.indexOf('=')
    if (separator === -1) options[arg.slice(2)] = 'true'
    else options[arg.slice(2, separator)] = arg.slice(separator + 1)
  }
  return options
}

/** 递归读取目录下的 manifest.json 片段(跳过合并输出本身)。 */
function findManifestFiles(root, skipPath) {
  const found = []
  const stack = [root]
  while (stack.length > 0) {
    const dir = stack.pop()
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        stack.push(full)
      } else if (entry.isFile() && entry.name === 'manifest.json' && resolve(full) !== skipPath) {
        found.push(full)
      }
    }
  }
  return found.sort()
}

function writeManifest(out, manifest) {
  const target = join(out, 'manifest.json')
  writeFileSync(target, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return target
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  const version = args.version || DEFAULT_VERSION
  const baseUrl = args['base-url'] || releaseBaseUrl(version)
  const out = resolve(args.out || 'ocr-assets')
  mkdirSync(out, { recursive: true })

  if (args.merge !== undefined) {
    const root = resolve(args.merge)
    const target = resolve(join(out, 'manifest.json'))
    const manifests = findManifestFiles(root, target).map((file) =>
      JSON.parse(readFileSync(file, 'utf8')),
    )
    if (manifests.length === 0) throw new Error(`no manifest fragments under ${root}`)
    const manifest = mergeManifests(version, manifests)
    const written = writeManifest(out, manifest)
    console.log(`[ocr-assets] merged ${manifests.length} manifest(s) into ${written}`)
    return
  }

  const platform = args.platform || process.platform
  const arch = args.arch || process.arch
  let result
  if (platform === 'darwin') {
    result = buildDarwinBundle({ arch, out })
  } else if (platform === 'win32') {
    result = buildWindowsBundle({ arch, out, prefix: args.prefix })
  } else {
    throw new Error(`unsupported platform: ${platform} (expected darwin or win32)`)
  }

  const manifest = buildManifest(version, baseUrl, [result.entry])
  const written = writeManifest(out, manifest)
  console.log(`[ocr-assets] built ${result.archive}`)
  console.log(`[ocr-assets] sha256 ${result.entry.sha256}`)
  console.log(`[ocr-assets] wrote ${written}`)
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (invokedDirectly) main()
