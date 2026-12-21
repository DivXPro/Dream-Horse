/** OCR 引擎标识:系统视觉接口 / Windows 本地方案 / 外部 tesseract 进程。 */
export type OcrEngineId = 'vision' | 'windows' | 'tesseract'

/** 待识别的一页:页码从 1 开始,png 为渲染后的位图。 */
export type OcrPage = { pageNumber: number; png: Buffer }

/** 平台无关的 OCR 引擎适配器;无法识别的页返回 null。 */
export type OcrEngine = {
  readonly id: OcrEngineId
  recognize(pages: OcrPage[], signal?: AbortSignal): Promise<(string | null)[]>
}

/** 整条链的结果:已识别页码 → 文本,以及最终仍失败的页码(输入顺序)。 */
export type OcrChainResult = { texts: Map<number, string>; failedPages: number[] }

/**
 * OCR 配置。`download` / `pathValue` / `discoveryCandidates` / `provisionWaitMs`
 * 仅用于测试注入或高级调优;生产实现见 Task 6、Task 7。
 */
export type OcrConfig = {
  platform: NodeJS.Platform
  arch: string
  visionCmd?: string
  windowsScript?: string
  tesseractCmd?: string
  lang?: string
  autoInstall: boolean
  cacheDir: string
  manifestUrl?: string
  /** 资产缓存版本:bump 后换用新缓存目录,实现离线升级(默认 `'1'`)。 */
  assetVersion?: string
  pdfBudgetMs?: number
  provisionWaitMs?: number
  download?: (url: string) => Promise<Buffer>
  pathValue?: string
  discoveryCandidates?: string[]
}

/** 链中没有任何引擎能产出文本(或引擎列表为空)。 */
export class OcrEngineUnavailableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OcrEngineUnavailableError'
  }
}

/** OCR 引擎资产下载失败。 */
export class OcrDownloadError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OcrDownloadError'
  }
}

/** OCR 所需的语言包缺失。 */
export class OcrLanguageMissingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OcrLanguageMissingError'
  }
}

export class OcrTimeoutError extends Error {
  constructor() {
    super('PDF processing exceeded its time budget')
    this.name = 'OcrTimeoutError'
  }
}
