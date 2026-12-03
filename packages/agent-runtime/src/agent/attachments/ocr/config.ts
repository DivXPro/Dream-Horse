import { join } from 'node:path'
import type { OcrConfig } from './types.js'

/** OCR 运行时资产的默认清单地址(GitHub Releases 固定 tag)。 */
export const DEFAULT_OCR_MANIFEST_URL =
  'https://github.com/DivXPro/Dream-Horse/releases/download/ocr-runtime-v1/manifest.json'

/** Integer > 0 only; anything else (missing, garbage, Infinity, 0) → fallback. */
function positiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 0) return fallback
  return parsed
}

/**
 * OCR 配置的环境变量映射。平台/架构取自当前进程,其余按需覆盖:
 *
 *   OCR_VISION_CMD        macOS Vision helper 路径
 *   OCR_WINDOWS_SCRIPT    Windows.Media.Ocr PowerShell 脚本路径
 *   OCR_TESSERACT_CMD     tesseract 可执行文件(回退 TESSERACT_CMD)
 *   OCR_LANG              语言(回退 TESSERACT_LANG)
 *   OCR_AUTO_INSTALL      '1' 时按需下载原生 tesseract
 *   OCR_CACHE_DIR         资产缓存目录(默认 <dataDir>/ocr)
 *   OCR_MANIFEST_URL      资产清单地址
 *   OCR_ASSET_VERSION     资产缓存版本(默认 1);bump 后换用新缓存目录
 *   OCR_PDF_TIMEOUT_MS    单篇 PDF 的 OCR 预算(默认 300000)
 */
export function ocrConfigFromEnv(
  env: Record<string, string | undefined>,
  dataDir: string,
): OcrConfig {
  const visionCmd = env['OCR_VISION_CMD']
  const windowsScript = env['OCR_WINDOWS_SCRIPT']
  const tesseractCmd = env['OCR_TESSERACT_CMD'] || env['TESSERACT_CMD']
  const lang = env['OCR_LANG'] || env['TESSERACT_LANG']
  const manifestUrl = env['OCR_MANIFEST_URL']

  return {
    platform: process.platform,
    arch: process.arch,
    ...(visionCmd ? { visionCmd } : {}),
    ...(windowsScript ? { windowsScript } : {}),
    ...(tesseractCmd ? { tesseractCmd } : {}),
    ...(lang ? { lang } : {}),
    autoInstall: env['OCR_AUTO_INSTALL'] === '1',
    cacheDir: env['OCR_CACHE_DIR'] || join(dataDir, 'ocr'),
    manifestUrl: manifestUrl || DEFAULT_OCR_MANIFEST_URL,
    assetVersion: env['OCR_ASSET_VERSION'] || '1',
    pdfBudgetMs: positiveInt(env['OCR_PDF_TIMEOUT_MS'], 300_000),
  }
}
