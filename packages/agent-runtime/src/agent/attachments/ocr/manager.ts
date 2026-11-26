import { accessSync, constants, existsSync } from 'node:fs'
import { waitForOcrOperation } from './abort.js'
import { runOcrChain } from './chain.js'
import { commonTesseractCandidates, findExecutable, resolveTesseractLang } from './discovery.js'
import { provisionerFor, cachedProvisioned } from './provision.js'
import type { OcrProvisioned } from './provision.js'
import { createTesseractEngine, tesseractLanguages } from './tesseract.js'
import type { TesseractInstall } from './tesseract.js'
import { OcrDownloadError, OcrEngineUnavailableError, OcrLanguageMissingError } from './types.js'
import type { OcrChainResult, OcrConfig, OcrEngine, OcrPage } from './types.js'
import { createVisionEngine } from './vision.js'
import { createWindowsOcrEngine } from './windows.js'

/** 单篇 PDF 的默认 OCR 预算;exported 供 `extractPdfText` 在无 manager 时回退。 */
export const DEFAULT_PDF_BUDGET_MS = 300_000
const DEFAULT_PROVISION_WAIT_MS = 180_000

/** Vision helper 只接受 BCP-47;tesseract 的 `chi_sim`/`eng` 在这里翻译。 */
const VISION_LANGS: Record<string, string> = {
  chi_sim: 'zh-Hans',
  eng: 'en-US',
}

function isExecutable(file: string): boolean {
  try {
    if (!existsSync(file)) return false
    accessSync(file, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * `OCR_LANG` → Vision 语言列表。未配置时同时启用中英文;
 * 显式配置时按 `+` 拆分并丢弃 Vision 不支持的 token(至少保留一个回退)。
 */
export function langToVisionLangs(lang: string | undefined): string[] {
  if (!lang) return ['zh-Hans', 'en-US']
  const mapped = lang
    .split('+')
    .map((token) => VISION_LANGS[token.trim()])
    .filter((value): value is string => value !== undefined)
  return mapped.length > 0 ? [...new Set(mapped)] : ['zh-Hans', 'en-US']
}

/** `OCR_LANG` → Windows.Media.Ocr 的单个 BCP-47 语言(取第一个 token)。 */
export function langToWindowsLang(lang: string | undefined): string | undefined {
  if (!lang) return undefined
  const first = lang.split('+')[0]?.trim()
  return first ? VISION_LANGS[first] : undefined
}

/**
 * 在给定时限内等待供给结果;超时按下载失败处理(工具层映射
 * `OCR_DOWNLOAD_FAILED`),底层 promise 异常则原样上抛。
 */
async function provisionWithin(
  pending: Promise<OcrProvisioned | null>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<OcrProvisioned | null> {
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(new OcrDownloadError('timed out waiting for the OCR download')), timeoutMs)
  try {
    return await waitForOcrOperation(pending, signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal)
  } finally {
    clearTimeout(timer)
  }
}

/** 一次供给尝试;`background` 区分启动预热与按需下载的错误语义。 */
type ProvisioningAttempt = { promise: Promise<OcrProvisioned | null>; background: boolean }

/**
 * OCR 引擎调度入口:按平台/配置组装引擎链,并按需预热原生 tesseract 下载。
 *
 * 引擎顺序(链上靠前的优先,单页失败才降级):
 * darwin Vision helper → win32 PowerShell 脚本 → 显式 tesseract →
 * PATH/常见安装目录的 tesseract → 自动供给的 tesseract。
 */
export class OcrManager {
  private provisioning: ProvisioningAttempt | undefined
  /** 已解析的供给结果;`undefined` 表示尚未 settle(不缓存瞬时状态)。 */
  private provisioned: OcrProvisioned | null | undefined

  constructor(private readonly config: OcrConfig) {}

  /** 单篇 PDF 的 OCR 预算,供 `extractPdfText` 在渲染循环里逐块检查。 */
  get budgetMs(): number {
    return this.config.pdfBudgetMs ?? DEFAULT_PDF_BUDGET_MS
  }

  /** 后台预热一次供给流程;失败只记日志,后续读取可以重新尝试。 */
  prefetch(): void {
    if (this.provisioning) return
    void this.startProvisioning(true).promise.catch(() => {})
  }

  async engines(signal?: AbortSignal): Promise<OcrEngine[]> {
    signal?.throwIfAborted()
    const config = this.config
    const engines: OcrEngine[] = []

    if (config.platform === 'darwin' && config.visionCmd && isExecutable(config.visionCmd)) {
      engines.push(
        createVisionEngine({ command: config.visionCmd, langs: langToVisionLangs(config.lang) }),
      )
    }

    if (config.platform === 'win32' && config.windowsScript && existsSync(config.windowsScript)) {
      const windowsLang = langToWindowsLang(config.lang)
      engines.push(
        createWindowsOcrEngine({
          script: config.windowsScript,
          ...(windowsLang ? { lang: windowsLang } : {}),
        }),
      )
    }

    let tesseractSeen = false
    let languageMissing = false

    const pathValue = config.pathValue ?? process.env['PATH']
    const candidates = config.discoveryCandidates ?? commonTesseractCandidates(config.platform)
    const tesseractBin = config.tesseractCmd
      ? findExecutable(config.tesseractCmd, pathValue, candidates, config.platform)
      : findExecutable('tesseract', pathValue, candidates, config.platform)

    if (tesseractBin) {
      tesseractSeen = true
      const languages = await tesseractLanguages(tesseractBin, undefined, signal)
      signal?.throwIfAborted()
      const lang = resolveTesseractLang(languages, config.lang)
      if (lang) engines.push(createTesseractEngine({ install: { bin: tesseractBin }, lang }))
      else languageMissing = true
    }

    // 自动供给作为链上最后一个引擎:系统引擎存在时也不跳过,
    // 但只有链上已无可用引擎时才阻塞等待下载。
    if (config.autoInstall) {
      // 已落盘/已解析的安装优先;两者都为空时再同步看一眼缓存
      // (另一进程可能刚好完成下载)。
      const settled = this.provisioned ?? cachedProvisioned(config)
      const attempt = this.provisioning ?? this.startProvisioning(engines.length > 0)
      // 已有引擎时不阻塞:后台尝试继续跑,失败只记日志,别变成 unhandled rejection。
      if (engines.length > 0) void attempt.promise.catch(() => {})
      let installed: OcrProvisioned | null = settled ?? null
      if (engines.length === 0) {
        try {
          installed = await provisionWithin(
            attempt.promise,
            config.provisionWaitMs ?? DEFAULT_PROVISION_WAIT_MS,
            signal,
          )
        } catch (error) {
          signal?.throwIfAborted()
          // 后台预热失败在本次读取里按「没有引擎」处理(已记日志);
          // 按需下载失败要如实上抛,工具层才能映射 OCR_DOWNLOAD_FAILED。
          if (!attempt.background && error instanceof OcrDownloadError) throw error
          installed = settled ?? null
        }
      }
      if (installed) {
        tesseractSeen = true
        const lang = resolveTesseractLang(installed.languages, config.lang)
        if (lang) engines.push(createTesseractEngine({ install: installOf(installed), lang }))
        else languageMissing = true
      }
    }

    if (engines.length > 0) return engines
    // 找到过 tesseract,只是缺请求的语言包:给出比「没有引擎」更准确的错误。
    if (tesseractSeen && languageMissing) {
      throw new OcrLanguageMissingError(
        `tesseract is installed but lacks the requested language data${config.lang ? ` (${config.lang})` : ''}`,
      )
    }
    throw new OcrEngineUnavailableError('no OCR engine is available on this machine')
  }

  async recognize(pages: OcrPage[]): Promise<OcrChainResult> {
    return runOcrChain(await this.engines(), pages, {
      deadline: Date.now() + this.budgetMs,
    })
  }

  /**
   * 启动一次供给并缓存到本次尝试。失败时清空缓存(不把瞬时故障永久固化),
   * 后台预热失败记录唯一一条日志。
   */
  private startProvisioning(background: boolean): ProvisioningAttempt {
    const attempt: ProvisioningAttempt = {
      background,
      promise: provisionerFor(this.config)
        .ensure()
        .then((value) => {
          this.provisioned = value
          return value
        })
        .catch((error: unknown) => {
          this.provisioned = undefined
          if (background) console.error('[agent-ocr] prefetch failed', error)
          this.provisioning = undefined
          throw error
        }),
    }
    this.provisioning = attempt
    return attempt
  }
}

function installOf(installed: OcrProvisioned): TesseractInstall {
  return {
    bin: installed.bin,
    tessdataDir: installed.tessdataDir,
    ...(installed.libDir ? { libDir: installed.libDir } : {}),
  }
}
