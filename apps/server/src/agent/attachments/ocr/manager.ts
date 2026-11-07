import { accessSync, constants, existsSync } from 'node:fs'
import { runOcrChain } from './chain.js'
import { commonTesseractCandidates, findExecutable, resolveTesseractLang } from './discovery.js'
import { provisionerFor } from './provision.js'
import type { OcrProvisioned } from './provision.js'
import { createTesseractEngine, tesseractLanguages } from './tesseract.js'
import type { TesseractInstall } from './tesseract.js'
import { OcrDownloadError, OcrEngineUnavailableError, OcrLanguageMissingError } from './types.js'
import type { OcrChainResult, OcrConfig, OcrEngine, OcrPage } from './types.js'
import { createVisionEngine } from './vision.js'
import { createWindowsOcrEngine } from './windows.js'

const DEFAULT_PDF_BUDGET_MS = 300_000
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

/** 在给定时限内等待供给结果;超时视为「没有安装」,失败则原样上抛。 */
function provisionWithin(
  pending: Promise<OcrProvisioned | null>,
  timeoutMs: number,
): Promise<OcrProvisioned | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), timeoutMs)
    pending.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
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

  constructor(private readonly config: OcrConfig) {}

  /** 后台预热一次供给流程;失败只记日志,后续读取可以重新尝试。 */
  prefetch(): void {
    if (this.provisioning) return
    void this.startProvisioning(true).promise.catch(() => {})
  }

  async engines(): Promise<OcrEngine[]> {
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
      const lang = resolveTesseractLang(await tesseractLanguages(tesseractBin), config.lang)
      if (lang) engines.push(createTesseractEngine({ install: { bin: tesseractBin }, lang }))
      else languageMissing = true
    }

    // 已有可用引擎时不等待下载:Vision/tesseract 主机不该被供给阻塞。
    if (config.autoInstall && engines.length === 0) {
      const attempt = this.provisioning ?? this.startProvisioning(false)
      let installed: OcrProvisioned | null = null
      try {
        installed = await provisionWithin(
          attempt.promise,
          config.provisionWaitMs ?? DEFAULT_PROVISION_WAIT_MS,
        )
      } catch (error) {
        // 后台预热失败在本次读取里按「没有引擎」处理(已记日志);
        // 按需下载失败要如实上抛,工具层才能映射 OCR_DOWNLOAD_FAILED。
        if (!attempt.background && error instanceof OcrDownloadError) throw error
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
      deadline: Date.now() + (this.config.pdfBudgetMs ?? DEFAULT_PDF_BUDGET_MS),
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
        .catch((error: unknown) => {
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
