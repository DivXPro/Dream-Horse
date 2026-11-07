export interface UpdateInfoFileEntry {
  url: string
  sha512?: string
  size?: number
  blockMapSize?: number
  [key: string]: unknown
}

export interface MergedUpdateInfo {
  version: string
  files: UpdateInfoFileEntry[]
  releaseDate?: string
  path?: string
  sha512?: string
  [key: string]: unknown
}

/**
 * 合并同一文件名(如 latest-mac.yml)的多个 yml 来源,见
 * scripts/merge-updater-meta.mjs 文件头注释。
 */
export function mergeUpdateInfoSources(
  name: string,
  sources: string[],
  requiredArchs: string[],
): { merged: MergedUpdateInfo; files: UpdateInfoFileEntry[] }
