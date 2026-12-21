import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { OcrDownloadError } from './types.js'
import type { OcrConfig } from './types.js'

/** 清单中单个平台的 tesseract 资产;路径均相对于解压后的安装目录。 */
export type OcrManifestAsset = {
  url: string
  sha256: string
  format: 'tar.gz' | 'zip'
  bin: string
  libDir?: string
  tessdataDir?: string
  languages: string[]
}

/** 运行时资产清单,`assets` 以 `<platform>-<arch>`(或平台名)为键。 */
export type OcrManifest = { version: string; assets: Record<string, OcrManifestAsset> }

/** 已落盘的 tesseract 安装;返回绝对路径。 */
export type OcrProvisioned = {
  bin: string
  libDir?: string
  tessdataDir: string
  languages: string[]
}

/** 进程内共享同一安装 promise 的调度入口。 */
export type OcrProvisioner = { ensure(): Promise<OcrProvisioned | null> }

/** 写进安装目录的元数据,便于无网络时直接从缓存恢复结果。 */
type InstallMeta = {
  bin: string
  libDir?: string
  tessdataDir: string
  languages: string[]
}

const DOWNLOAD_TIMEOUT_MS = 300_000
const LOCK_POLL_MS = 200
const DEFAULT_LOCK_TIMEOUT_MS = 120_000
const META_FILE = '.ocr-install.json'
const DEFAULT_ASSET_VERSION = '1'
/** 锁文件超过下载预算仍未释放,视为崩溃残留,可直接接管。 */
const STALE_LOCK_MS = DOWNLOAD_TIMEOUT_MS

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

/**
 * 临时压缩包文件名。必须保留与格式一致的扩展名:Windows 的 `Expand-Archive`
 * 依据 `.zip` 后缀识别归档,无扩展名的临时文件会解压失败。
 */
export function tempArchiveName(format: OcrManifestAsset['format'], id: string): string {
  return format === 'zip' ? `.tmp-${id}.zip` : `.tmp-${id}.tar.gz`
}

/** 有代理时走 curl(它自己读取代理环境变量,行为与 updater 一致)。 */
export function defaultDownload(url: string): Promise<Buffer> {
  return process.env['HTTPS_PROXY'] || process.env['HTTP_PROXY']
    ? curlDownload(url)
    : fetchDownload(url)
}

function curlDownload(url: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn('curl', ['-L', '--fail', '--max-time', '300', '-sS', url], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const chunks: Buffer[] = []
    let stderr = ''
    child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(chunks))
      else reject(new Error(stderr.trim() || `curl exited with code ${code}`))
    })
  })
}

async function fetchDownload(url: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
  return Buffer.from(await response.arrayBuffer())
}

function isManifest(value: unknown): value is OcrManifest {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as { version?: unknown; assets?: unknown }
  return (
    typeof candidate.version === 'string' &&
    typeof candidate.assets === 'object' &&
    candidate.assets !== null
  )
}

function isAsset(asset: OcrManifestAsset | undefined): asset is OcrManifestAsset {
  return (
    asset !== undefined &&
    typeof asset.url === 'string' &&
    typeof asset.sha256 === 'string' &&
    (asset.format === 'tar.gz' || asset.format === 'zip') &&
    typeof asset.bin === 'string' &&
    Array.isArray(asset.languages)
  )
}

/** 读取清单;下载或解析失败统一包装成 `OcrDownloadError`。 */
async function readManifest(config: OcrConfig): Promise<OcrManifest> {
  if (!config.manifestUrl) throw new OcrDownloadError('OCR manifest URL is not configured')
  const download = config.download ?? defaultDownload
  let raw: Buffer
  try {
    raw = await download(config.manifestUrl)
  } catch (error) {
    throw new OcrDownloadError(`failed to download OCR manifest: ${errorMessage(error)}`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.toString('utf8'))
  } catch (error) {
    throw new OcrDownloadError(`invalid OCR manifest: ${errorMessage(error)}`)
  }
  if (!isManifest(parsed)) throw new OcrDownloadError('invalid OCR manifest')
  return parsed
}

/**
 * 资产键候选:先按 `<platform>-<arch>` 精确匹配,再退到仅平台名
 * (清单可按平台统一下发与架构无关的构建)。命中的键同时作为缓存子目录名。
 */
function assetKeyCandidates(config: OcrConfig): string[] {
  return [`${config.platform}-${config.arch}`, config.platform]
}

function pickAsset(
  manifest: OcrManifest,
  config: OcrConfig,
): { key: string; asset: OcrManifestAsset } | null {
  for (const key of assetKeyCandidates(config)) {
    const asset = manifest.assets[key]
    if (asset) return { key, asset }
  }
  return null
}

function toMeta(asset: OcrManifestAsset): InstallMeta {
  return {
    bin: asset.bin,
    ...(asset.libDir ? { libDir: asset.libDir } : {}),
    tessdataDir: asset.tessdataDir ?? 'share/tessdata',
    languages: asset.languages,
  }
}

/** 把相对路径解析成安装目录下的绝对路径;bin 不存在视为未安装。 */
function resolveInstall(installDir: string, meta: InstallMeta): OcrProvisioned | null {
  const bin = join(installDir, meta.bin)
  if (!existsSync(bin)) return null
  const libDir = meta.libDir ? join(installDir, meta.libDir) : undefined
  return {
    bin,
    ...(libDir && existsSync(libDir) ? { libDir } : {}),
    tessdataDir: join(installDir, meta.tessdataDir),
    languages: meta.languages,
  }
}

function readCachedInstall(installDir: string): OcrProvisioned | null {
  try {
    const meta = JSON.parse(readFileSync(join(installDir, META_FILE), 'utf8')) as InstallMeta
    if (
      typeof meta.bin !== 'string' ||
      typeof meta.tessdataDir !== 'string' ||
      !Array.isArray(meta.languages)
    ) {
      return null
    }
    return resolveInstall(installDir, meta)
  } catch {
    return null
  }
}

/**
 * 资产版本:缓存路径的一部分。默认 `'1'`;要强制客户端换包时 bump
 * `OCR_ASSET_VERSION`,无需清空用户缓存目录。
 */
export function resolveAssetVersion(config: OcrConfig): string {
  return config.assetVersion || DEFAULT_ASSET_VERSION
}

/**
 * 无网络地读取指定资产版本的缓存:
 * `<cacheDir>/tesseract/<assetVersion>/<assetKey>/`。
 */
function cachedInstall(
  cacheDir: string,
  assetVersion: string,
  assetKeys: string[],
): OcrProvisioned | null {
  const root = join(cacheDir, 'tesseract', assetVersion)
  for (const assetKey of assetKeys) {
    const install = readCachedInstall(join(root, assetKey))
    if (install) return install
  }
  return null
}

/** 同步读取已落盘安装(不触网);供已有引擎的链做非阻塞补链。 */
export function cachedProvisioned(config: OcrConfig): OcrProvisioned | null {
  if (!config.autoInstall) return null
  return cachedInstall(config.cacheDir, resolveAssetVersion(config), assetKeyCandidates(config))
}

/** 锁文件 mtime 超过下载预算即视为崩溃残留,不再无限等待。 */
function isStaleLock(lockPath: string): boolean {
  try {
    return Date.now() - statSync(lockPath).mtimeMs > STALE_LOCK_MS
  } catch {
    return false
  }
}

/**
 * 抢占缓存锁:创建成功即持有;已被占用时每 200 ms 轮询,
 * 超过下载预算的残留锁直接接管,其余超时抛 `OcrDownloadError`。
 * 返回释放函数,重复调用无副作用。
 */
async function acquireLock(lockPath: string, timeoutMs: number): Promise<() => void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      const fd = openSync(lockPath, 'wx')
      closeSync(fd)
      return () => {
        try {
          unlinkSync(lockPath)
        } catch {
          // 锁已被其他进程清理。
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw new OcrDownloadError(`failed to lock OCR cache: ${errorMessage(error)}`)
      }
      if (isStaleLock(lockPath)) {
        try {
          unlinkSync(lockPath)
        } catch {
          // 另一个进程已接管;下一轮重新竞争。
        }
        continue
      }
      if (Date.now() >= deadline) {
        throw new OcrDownloadError('timed out waiting for another OCR download')
      }
      await delay(LOCK_POLL_MS)
    }
  }
}

async function downloadAsset(config: OcrConfig, url: string): Promise<Buffer> {
  const download = config.download ?? defaultDownload
  try {
    return await download(url)
  } catch (error) {
    throw new OcrDownloadError(`failed to download OCR asset: ${errorMessage(error)}`)
  }
}

/** 用系统自带工具解压;Windows 的 zip 走 PowerShell,其余用 tar/unzip。 */
function extract(
  format: OcrManifestAsset['format'],
  archive: string,
  target: string,
  platform: NodeJS.Platform,
): void {
  let command: string
  let args: string[]
  if (format === 'tar.gz') {
    command = 'tar'
    args = ['-xzf', archive, '-C', target]
  } else if (platform === 'win32') {
    command = 'powershell.exe'
    args = [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Expand-Archive -LiteralPath ${psQuote(archive)} -DestinationPath ${psQuote(target)}`,
    ]
  } else {
    command = 'unzip'
    args = ['-q', archive, '-d', target]
  }

  const result = spawnSync(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  if (result.error) {
    throw new OcrDownloadError(`failed to extract OCR archive: ${result.error.message}`)
  }
  if (result.status !== 0) {
    const stderr = result.stderr?.toString().trim()
    throw new OcrDownloadError(`failed to extract OCR archive${stderr ? `: ${stderr}` : ''}`)
  }
}

function pruneEmptyDirs(paths: string[]): void {
  for (const path of paths) {
    try {
      rmdirSync(path)
    } catch {
      // 目录非空或从未创建,保留现状。
    }
  }
}

/**
 * 按需下载并安装 tesseract 资产。已缓存时完全离线返回;
 * `autoInstall` 关闭或清单中没有当前平台资产时返回 null。
 */
export async function provisionTesseract(config: OcrConfig): Promise<OcrProvisioned | null> {
  if (!config.autoInstall) return null
  const assetVersion = resolveAssetVersion(config)
  const assetKeys = assetKeyCandidates(config)

  const cached = cachedInstall(config.cacheDir, assetVersion, assetKeys)
  if (cached) return cached

  const manifest = await readManifest(config)
  const resolved = pickAsset(manifest, config)
  if (!resolved) return null
  if (!isAsset(resolved.asset)) throw new OcrDownloadError('invalid OCR manifest asset')
  const { asset } = resolved

  const tesseractRoot = join(config.cacheDir, 'tesseract')
  const root = join(tesseractRoot, assetVersion)
  const installDir = join(root, resolved.key)
  const meta = toMeta(asset)

  // 清单缓存布局中的既有安装(没有元数据文件时也能复用)。
  const existing = resolveInstall(installDir, meta)
  if (existing) return existing

  const createdCacheDir = !existsSync(config.cacheDir)
  const createdRoot = !existsSync(root)
  mkdirSync(root, { recursive: true })

  let release: (() => void) | undefined
  let tempFile: string | undefined
  let extractDir: string | undefined
  let failed = false
  try {
    release = await acquireLock(
      join(root, '.lock'),
      config.provisionWaitMs ?? DEFAULT_LOCK_TIMEOUT_MS,
    )

    // 等锁期间别的进程可能已完成安装。
    const raced =
      cachedInstall(config.cacheDir, assetVersion, assetKeys) ?? resolveInstall(installDir, meta)
    if (raced) return raced

    const bytes = await downloadAsset(config, asset.url)
    tempFile = join(root, tempArchiveName(asset.format, randomUUID()))
    writeFileSync(tempFile, bytes)

    const actual = createHash('sha256').update(bytes).digest('hex')
    if (actual !== asset.sha256.toLowerCase()) throw new OcrDownloadError('checksum mismatch')

    extractDir = join(root, `.tmp-extract-${randomUUID()}`)
    mkdirSync(extractDir, { recursive: true })
    extract(asset.format, tempFile, extractDir, config.platform)

    // 先校验解压结果再发布:清单与归档布局不符时不能把残缺目录 rename 进缓存,
    // 否则后续安装会因目标已存在(ENOTEMPTY/EPERM)而永久失败。
    if (!resolveInstall(extractDir, meta)) {
      throw new OcrDownloadError('extracted OCR asset is incomplete')
    }

    writeFileSync(join(extractDir, META_FILE), JSON.stringify(meta), 'utf8')
    try {
      renameSync(extractDir, installDir)
      extractDir = undefined
    } catch (error) {
      // Windows 上目标目录已存在时 rename 会失败;若并发安装已完整,直接复用。
      const concurrent = resolveInstall(installDir, meta)
      if (!concurrent) throw error
      return concurrent
    }

    const installed = resolveInstall(installDir, meta)
    if (!installed) {
      // 兜底:发布后校验失败时移除刚写入的目录,避免污染缓存。
      rmSync(installDir, { recursive: true, force: true })
      throw new OcrDownloadError('extracted OCR asset is incomplete')
    }
    return installed
  } catch (error) {
    failed = true
    throw error instanceof OcrDownloadError ? error : new OcrDownloadError(errorMessage(error))
  } finally {
    release?.()
    if (tempFile) rmSync(tempFile, { force: true })
    if (extractDir) rmSync(extractDir, { recursive: true, force: true })
    if (failed) {
      pruneEmptyDirs([
        root,
        ...(createdRoot ? [tesseractRoot] : []),
        ...(createdCacheDir ? [config.cacheDir] : []),
      ])
    }
  }
}

const provisioners = new WeakMap<OcrConfig, Promise<OcrProvisioned | null>>()

/**
 * 同一配置对象共用一个安装 promise(并发调用不会重复下载);
 * 失败时移除缓存,允许后续重试。
 */
export function provisionerFor(config: OcrConfig): OcrProvisioner {
  return {
    ensure(): Promise<OcrProvisioned | null> {
      const pending = provisioners.get(config)
      if (pending) return pending
      const promise = provisionTesseract(config).catch((error: unknown) => {
        provisioners.delete(config)
        throw error
      })
      provisioners.set(config, promise)
      return promise
    },
  }
}
