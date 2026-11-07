import { accessSync, constants, existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'

/** 判断文件存在且可执行;任何权限/IO 错误都视为不可用。 */
function isExecutable(file: string): boolean {
  try {
    if (!existsSync(file)) return false
    accessSync(file, constants.X_OK)
    return true
  } catch {
    return false
  }
}

function pathDelimiter(platform: NodeJS.Platform): string {
  return platform === 'win32' ? ';' : delimiter
}

/**
 * 查找 OCR 可执行文件。`name` 本身是路径时只校验该路径;否则先按 PATH,
 * 再按平台常见安装位置(`candidates`)依次探测。找不到返回 null。
 */
export function findExecutable(
  name: string,
  pathValue: string | undefined,
  candidates: string[],
  platform: NodeJS.Platform,
): string | null {
  if (name.includes('/') || name.includes('\\')) {
    return isExecutable(name) ? name : null
  }

  const fileName =
    platform === 'win32' && !name.toLowerCase().endsWith('.exe') ? `${name}.exe` : name

  for (const dir of pathValue ? pathValue.split(pathDelimiter(platform)) : []) {
    if (!dir) continue
    const candidate = join(dir, fileName)
    if (isExecutable(candidate)) return candidate
  }

  for (const candidate of candidates) {
    if (isExecutable(candidate)) return candidate
  }

  return null
}

/** 各平台 tesseract 的常见安装路径(Windows 使用 exe 全路径)。 */
export function commonTesseractCandidates(platform: NodeJS.Platform): string[] {
  switch (platform) {
    case 'darwin':
      return ['/opt/homebrew/bin/tesseract', '/usr/local/bin/tesseract']
    case 'win32':
      return ['C:\\Program Files\\Tesseract-OCR\\tesseract.exe']
    default:
      return ['/usr/bin/tesseract', '/usr/local/bin/tesseract']
  }
}

/**
 * 解析可用语言:显式请求(支持 `eng+chi_sim`)必须全部安装;
 * 未请求时优先简体中文,其次英文,都没有则不可用。
 */
export function resolveTesseractLang(available: string[], requested?: string): string | null {
  if (requested) {
    const tokens = requested
      .split('+')
      .map((token) => token.trim())
      .filter(Boolean)
    if (tokens.length === 0) return null
    return tokens.every((token) => available.includes(token)) ? tokens.join('+') : null
  }

  if (available.includes('chi_sim')) return 'chi_sim'
  if (available.includes('eng')) return 'eng'
  return null
}
